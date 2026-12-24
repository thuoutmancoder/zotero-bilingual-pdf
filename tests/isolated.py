"""Offline preferences shared by desktop acceptance and developer fixtures."""
import json


def options(root):
    data = root / "data"
    return {"intl.locale.requested":"zh-CN", "extensions.zotero.fulltextFixture.root": str(root), "extensions.zotero.useDataDir": True,
        "extensions.zotero.dataDir": str(data), "extensions.zotero.firstRun2": False,
        "extensions.zoteroWinWordIntegration.skipInstallation": True,
        "extensions.zoteroOpenOfficeIntegration.skipInstallation": True,
        "extensions.zotero.firstRunGuidance": False, "extensions.zotero.automaticScraperUpdates": False,
        "extensions.zotero.httpServer.enabled": False, "extensions.autoDisableScopes": 0,
        "extensions.enabledScopes": 1, "extensions.startupScanScopes": 1, "extensions.update.enabled": False,
        "app.update.auto": False, "network.proxy.type": 1, "network.proxy.ssl": "127.0.0.1",
        "network.proxy.ssl_port": 9, "network.proxy.http": "127.0.0.1", "network.proxy.http_port": 9}


def write(profile, prefs):
    content = "".join(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in prefs.items())
    (profile/"user.js").write_text(content, "utf8", newline="\n")
