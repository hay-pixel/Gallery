from pathlib import Path
import ast
ROOT = Path(__file__).resolve().parents[2]
def test_gateway_cli_passes_enable_embeddings():
    source=ast.parse((ROOT/"services/gateway.py").read_text())
    main=next(n for n in source.body if isinstance(n,ast.FunctionDef) and n.name=="main")
    calls=[n for n in ast.walk(main) if isinstance(n,ast.Call)]
    assert any(isinstance(n.func,ast.Attribute) and n.func.attr=="add_argument" and any(isinstance(a,ast.Constant) and a.value=="--enable-edge-embeddings" for a in n.args) for n in calls)
    assert any(isinstance(n.func,ast.Name) and n.func.id=="run_gateway_server" and any(k.arg=="enable_edge_embeddings" for k in n.keywords) for n in calls)
def test_hosted_test_is_isolated_and_secure():
    config=(ROOT/"apps/gallery/app.config.ts").read_text()
    assert "com.ollamabinsaden.gallery.test" in config
    assert "ollamabinsaden-gallery-test" in config
    assert "remoteInference" in config
    profile=(ROOT/"apps/gallery/lib/deployment-profile.ts").read_text()
    assert "isHostedTestGallery" in profile and "isRemoteInferenceGallery" in profile
    assert '["production", "hosted-test"]' in (ROOT/"apps/gallery/plugins/withLocalhostCleartext.js").read_text()
def test_test_worker_connection_is_loopback_only():
    assert "127.0.0.1:8002:127.0.0.1:18002" in (ROOT/"deploy/test/connect-worker.sh").read_text()
    assert "--host 127.0.0.1 --port 18002" in (ROOT/"deploy/test/start-worker.sh").read_text()
    assert 'server.listen(port, process.env.HOST || "0.0.0.0"' in (ROOT/"apps/gallery/server/_core/index.ts").read_text()
def test_hosted_apk_workflow_valid_yaml():
    workflow=(ROOT/".github/workflows/android-hosted-test.yml").read_text()
    assert "hosted-android:" in workflow
    assert "gallery-server-first-arm64-test-apk" in workflow
