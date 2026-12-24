/* Test profile only. Exercise the unmodified built-in provider all the
 * way to its XHR boundary. No remote requests or daily profile required. */
async function offlineEndpoint(handler) {
  const root=Zotero.Prefs.get("fulltextFixture.root");
  if (!root || PathUtils.join(root,"data")!==Zotero.DataDirectory.dir) throw Error("Not a fixture");
  const base="http://127.0.0.1:9000/v1";
  const api=Zotero.BilingualPDFSettings;
  if (!api) throw Error("No built-in providers");
  Zotero.Prefs.set("bilingualPDF.llmBatch",false);
  await api.save("openai",{url:base,model:"fixture-model",region:"",from:"auto",to:"zh-CN",key:"fixture-only"});
  const win=Zotero.getMainWindow();
  if (win.__sfbTestHttp) { win.__sfbTestHttp.translate=handler;return; }
  const controller={translate:handler};
  win.__sfbTestHttp=controller;
  const Native=win.XMLHttpRequest;
  win.XMLHttpRequest=new Proxy(Native,{construct(target,args) {
    const xhr=new target(...args);
    let fake=null;
    return new Proxy(xhr,{
      get(obj,k){
        if(k==="open") return (method,url,...rest)=>{
          if (!String(url).startsWith(base+"/")) return obj.open(method,url,...rest);
          fake={
            status:0,channel:{QueryInterface:()=>({})},
            setRequestHeader(){},getResponseHeader(){return null;},
            abort(){this.aborted=true;this.onabort?.();},
            async send(data){
              try {
                const msg=JSON.parse(data);
                if (method!=="POST" || url!==base+"/chat/completions" || msg.model!=="fixture-model" || msg.stream!==false) throw Error("Invalid provider request");
                const [system,user]=msg.messages;
                const description=system.content.match(/in the user input: ("(?:[^"\\]|\\.)*")\./)?.[1];
                const args={service:"openai",langto:"zh-CN",title:description?JSON.parse(description):"",system:system.content};
                const response=await controller.translate(user.content,args);
                if (this.aborted) return;
                this.status=response.status==="success"?200:response.status||400;
                this.response={choices:[{message:{content:response.result}}]};
                this.onload?.();
              } catch {this.status=400;this.onerror?.();}
            }
          };
        };
        const dest=fake||obj,value=dest[k];
        return typeof value==="function"?value.bind(dest):value;
      },
      set(obj,k,v){(fake||obj)[k]=v;return true;}
    });
  }});
}

