"""Export the pinned Paddle weights as device-neutral ONNX. No training or network.

Builder only. Run with Python 3.12, numpy, onnx 1.17 and PyYAML. The FormulaNet
graph has a shape-dependent while loop. Split it into one encoder and a
three-token decoder with an explicit cache. All weights come from the pinned
PP-FormulaNet_plus-S PIR, including its tokenizer. Other PIRs are rejected.
"""
import argparse
from hashlib import file_digest
import json
import math
from pathlib import Path
import shutil
import struct
import tarfile
from tempfile import TemporaryDirectory

import numpy as np
import onnx
from onnx import helper as oh, numpy_helper as nh, TensorProto as T
import yaml

HERE = Path(__file__).resolve().parent
INPUTS = json.loads((HERE / "inputs.json").read_bytes())
OUTPUTS = json.loads((HERE / "models.json").read_bytes())


def check(path, expected):
    if path.is_symlink() or not path.is_file():
        raise ValueError("Missing regular file: " + path.name)
    with path.open("rb") as f:
        if file_digest(f, "sha256").hexdigest() != expected:
            raise ValueError("Unexpected weights: " + path.name)
    return path


def prepare(downloads, target):
    """Use only data files with pinned hashes. Ignore archive-supplied paths."""
    for entry in INPUTS:
        archive = check(downloads/entry["name"], entry["sha256"])
        if "members" not in entry:
            continue
        model = entry["name"].removesuffix("_infer.tar")
        folder = target/model
        folder.mkdir()
        pending = dict(entry["members"])
        with tarfile.open(archive, "r:") as tar:
            for m in tar:
                name = Path(m.name).name
                if not m.isfile() or name not in pending:
                    continue
                with tar.extractfile(m) as src, (folder/name).open("xb") as dst:
                    shutil.copyfileobj(src, dst)
                check(folder/name, pending.pop(name))
        if pending:
            raise ValueError("Missing input for " + model)


def tensor(name, dims, dtype=T.FLOAT):
    return oh.make_tensor_value_info(name, dtype, dims)


def export_layout(source, out):
    """Stop just before dynamic NMS. Use the same input dimensions on every platform."""
    model = onnx.load(source)
    graph = model.graph
    nms, = (n for n in graph.node if n.op_type == "NonMaxSuppression")
    boxes, scores = nms.input[:2]
    wanted = {boxes, scores}
    nodes = []
    for node in reversed(graph.node):
        if wanted.intersection(node.output):
            wanted.update(node.input)
            nodes.append(node)
    dims = {"image": [1, 3, 480, 480], "scale_factor": [1, 2]}
    result = oh.make_graph(list(reversed(nodes)), "PP-DocLayout-S",
                           [tensor(x.name, dims[x.name]) for x in graph.input if x.name in wanted],
                           [tensor(boxes, [1, "boxes", 4]), tensor(scores, [1, 23, "boxes"])],
                           [x for x in graph.initializer if x.name in wanted])
    # Keep the rank of every MatMul unambiguous. Write the 8 DFL weights as a column.
    # Every consumer immediately reshapes these values to [1, anchors, 4].
    by_name = {name: n for n in result.node for name in n.output}
    multiplications = [n for n in result.node if n.op_type == "MatMul"]
    if len(multiplications) != 4:
        raise ValueError("Unexpected box regression heads")
    for name in {n.input[1] for n in multiplications}:
        source_node = by_name[name]
        weights = source_node.attribute[0].t
        if source_node.op_type != "Constant" or list(weights.dims) != [8]:
            raise ValueError("Unexpected box distribution weights")
        weights.CopyFrom(nh.from_array(nh.to_array(weights).reshape(8, 1), weights.name))
    model.graph.CopyFrom(result)
    onnx.checker.check_model(model)
    onnx.save(model, out)


def parameters(path, ops):
    # Paddle saves named FP32 tensors sorted by name. Never load Python pickles.
    params = sorted((x for x in ops if x["#"] == "p"), key=lambda x: x["A"][3])
    result = {}
    with path.open("rb") as src:
        for item in params:
            if src.read(16) != bytes(16):
                raise ValueError("Unexpected Paddle tensor header")
            n, = struct.unpack("<I", src.read(4))
            if not 2 <= n <= 256 or src.read(n)[:2] != b"\x08\x05":
                raise ValueError("Expected a dense FP32 tensor")
            tid = item["O"]["%"]
            shape = item["O"]["TT"]["D"][1]
            result[tid] = np.frombuffer(src.read(math.prod(shape) * 4), dtype="<f4").reshape(shape)
        if src.read(1):
            raise ValueError("Unexpected weights after final tensor")
    return result


class Graph:
    def __init__(self, weights):
        self.weights, self.params, self.nodes = weights, {}, []

    def constant(self, name, value):
        if name not in self.params:
            self.params[name] = nh.from_array(np.asarray(value), name)
        return name

    def weight(self, tid):
        return self.constant("p" + str(tid), self.weights[tid])

    def node(self, op, *args, out=None, **attrs):
        name = out or "v" + str(len(self.nodes))
        inputs = [self.weight(i) if isinstance(i, int) else i for i in args]
        self.nodes.append(oh.make_node(op, inputs, [name], name=name, **attrs))
        return name

    def linear(self, x, w):
        return self.node("Add", self.node("MatMul", x, w), w - 1)

    def norm(self, x, w):
        return self.node("LayerNormalization", x, w, w - 1, axis=-1, epsilon=1e-5)

    def heads(self, x, count, out=None):
        shape = self.constant(f"split{count}", np.array([1, count, 16, 24], np.int64))
        return self.node("Transpose", self.node("Reshape", x, shape), perm=[0, 2, 1, 3], out=out)

    def save(self, path, inputs, outputs):
        model = oh.make_model(oh.make_graph(self.nodes, path.stem, inputs, outputs,
                                            list(self.params.values())),
                              producer_name="bilingual-pdf", opset_imports=[oh.make_opsetid("", 17)])
        model.ir_version = 8
        onnx.checker.check_model(model)
        onnx.save(model, path)


def attr(value):
    if isinstance(value, list):
        return [attr(a) for a in value]
    if isinstance(value, dict):
        return attr(value.get("D"))
    return value


def encoder(graph, ops, path):
    """Rebuild PPHGNetV2. Precompute cross-attention for both decoder layers."""
    g = graph
    vals = {tid: tid for tid in g.weights}
    for item in ops[464:704]:
        op = item["#"].split(".")[-1]
        a = {e["N"]: attr(e["AT"]) for e in item["A"]}
        args = [vals[i["%"]] for i in item.get("I", [])]
        if op == "data":
            x = "x"
        elif op == "repeat_interleave":
            x = g.node("Concat", *args * 3, axis=1)
        elif op in ("conv2d", "depthwise_conv2d"):
            # The stem's two even 2x2 kernels have asymmetric padding.
            pads = [0, 0, 1, 1] if a["padding_algorithm"] == "SAME" else a["paddings"] * 2
            x = g.node("Conv", *args, pads=pads, strides=a["strides"],
                       dilations=a["dilations"], group=a["groups"])
        elif op == "batch_norm_":
            x = g.node("BatchNormalization", args[0], args[3], args[4], args[1], args[2],
                       epsilon=a["epsilon"])
        elif op == "relu":
            x = g.node("Relu", *args)
        elif op in ("full", "full_int_array"):
            x = a["value"]
        elif op == "pool2d":
            x = g.node("MaxPool", args[0], kernel_shape=args[1], strides=[1, 1], pads=[0, 0, 1, 1])
        elif op == "combine":
            x = args
        elif op == "concat":
            x = g.node("Concat", *args[0], axis=int(args[1]))
        elif op == "add":
            x = g.node("Add", *args)
        else:
            raise ValueError("Unexpected backbone op: " + op)
        vals[item["O"][0]["%"]] = x
    x = g.node("Reshape", vals[1104], g.constant("flatten", np.array([1, 2048, 144], np.int64)))
    x = g.linear(g.node("Transpose", x, perm=[0, 2, 1]), 2)
    outputs = []
    for i, w in enumerate((49, 23)):
        for part, tid in (("key", w), ("value", w - 2)):
            name = "cross_" + part + str(i)
            g.heads(g.linear(x, tid), 144, name)
            outputs.append(tensor(name, [1, 16, 144, 24]))
    g.save(path, [tensor("x", [1, 1, 384, 384])], outputs)


def decoder(g, path):
    # PP-FormulaNet_plus-S generates three tokens together. The original
    # padding mask is all ones and the resulting additive mask is zero.
    inputs = [tensor("ids", [1, 3], T.INT64), tensor("position", [1, 3], T.INT64)]
    outputs = [tensor("tokens", [1, 3], T.INT64)]
    emb = g.node("Gather", 61, "ids", axis=0)
    emb = g.node("Mul", emb, g.constant("word_scale", np.float32(math.sqrt(384))))
    x = g.norm(g.node("Add", emb, g.node("Gather", 60, "position", axis=0)), 7)
    merge = g.constant("merge", np.array([1, 3, 384], np.int64))
    inv = g.constant("scale", np.float32(1 / math.sqrt(24)))
    for layer, w in enumerate((59, 33)):
        for cross, base in ((False, w), (True, w - 10)):
            residual = x
            normalized = g.norm(x, base - 8)
            q = g.heads(g.node("Mul", g.linear(normalized, base - 4), inv), 3)
            kv = []
            for part, tid in (("key", base), ("value", base - 2)):
                name = part + str(layer)
                if cross:
                    inputs.append(tensor("cross_" + name, [1, 16, 144, 24]))
                    kv.append("cross_" + name)
                else:
                    inputs.append(tensor("past_" + name, [1, 16, "n", 24]))
                    outputs.append(tensor("next_" + name, [1, 16, "n3", 24]))
                    current = g.heads(g.linear(normalized, tid), 3)
                    kv.append(g.node("Concat", "past_" + name, current, axis=2, out="next_" + name))
            attention = g.node("MatMul", q, g.node("Transpose", kv[0], perm=[0, 1, 3, 2]))
            result = g.node("MatMul", g.node("Softmax", attention, axis=-1), kv[1])
            result = g.node("Reshape", g.node("Transpose", result, perm=[0, 2, 1, 3]), merge)
            x = g.node("Add", residual, g.linear(result, base - 6))
        h = g.linear(g.norm(x, w - 24), w - 20)
        erf = g.node("Erf", g.node("Div", h, g.constant("root2", np.float32(math.sqrt(2)))))
        gelu = g.node("Mul", g.node("Mul", h, g.constant("half", np.float32(.5))),
                      g.node("Add", erf, g.constant("one", np.float32(1))))
        x = g.node("Add", x, g.linear(gelu, w - 22))
    g.node("ArgMax", g.node("MatMul", g.norm(x, 5), 3), axis=-1, keepdims=0, out="tokens")
    g.save(path, inputs, outputs)


def generate(downloads, weights_dir, out):
    export_layout(downloads/"layout.onnx", out / "layout.onnx")
    for name in ("det.onnx", "rec.onnx"):
        shutil.copyfile(downloads / name, out / name)
    def data(model, suffix):
        return weights_dir/model/("inference." + suffix)
    name = "PP-FormulaNet_plus-S"
    program = json.loads(data(name, "json").read_bytes())["program"]
    ops = program["regions"][0]["blocks"][0]["ops"]
    weights = parameters(data(name, "pdiparams"), ops)
    encoder(Graph(weights), ops, out / "formula-encoder.onnx")
    decoder(Graph(weights), out / "formula-step.onnx")
    load = getattr(yaml, "CSafeLoader", yaml.SafeLoader)
    key = lambda n: yaml.load(data(n, "yml").read_bytes(), Loader=load)["PostProcess"]["character_dict"]
    vocab = key(name)["fast_tokenizer_file"]["model"]["vocab"]
    words = [None] * len(vocab)
    for text, index in vocab.items():
        words[index] = text
    if words[:4] != ["<s>", "<pad>", "</s>", "<unk>"] or None in words or len(words) != 50000:
        raise ValueError("Unexpected formula vocabulary")
    chars = [""] + key("PP-OCRv5_mobile_rec") + [" "]
    for file, values in [("formula.json", words), ("characters.json", chars)]:
        (out / file).write_bytes(json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode())


def convert(downloads, out):
    out.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=out.parent) as tmp:
        stage = Path(tmp)
        prepare(downloads,stage)
        generate(downloads,stage,stage)
        for name, sha in OUTPUTS.items():
            check(stage/name, sha)
            dst = out/name
            if dst.is_symlink() or dst.exists() and not dst.is_file():
                raise ValueError("Unsafe model destination " + name)
            if dst.exists():
                check(dst, sha)
        for name, sha in sorted(OUTPUTS.items()):
            if not (out/name).exists():
                (stage/name).rename(out/name)
            print(sha, name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--downloads", type=Path, default=HERE/"downloads")
    parser.add_argument("--out", type=Path, default=HERE/"models")
    args = parser.parse_args()
    convert(args.downloads,args.out)
