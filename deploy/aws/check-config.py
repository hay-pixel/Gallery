"""Offline configuration smoke checks; not a deployment or native build test."""
from pathlib import Path

root = Path(__file__).resolve().parents[2]
def read(path):
    return (root / path).read_text()
ai = read("deploy/aws/gallery-ai.service")
web = read("deploy/aws/gallery-web.service")
assert "--host 127.0.0.1 --port 8002" in ai
assert "RequiresMountsFor=/var/lib/gallery" in ai and "RequiresMountsFor=/var/lib/gallery" in web
assert "EnvironmentFile=/etc/gallery/gallery-web.env" in web
assert "127.0.0.1:11434" in read("deploy/aws/ollama.service")
assert "reverse_proxy 127.0.0.1:3000" in read("deploy/aws/Caddyfile")
installer = read("install-on-ec2.sh")
assert "pnpm build" in installer and "drizzle-kit migrate" in installer
assert "gallery_local_secret" not in installer
assert "GALLERY_INITIALIZE_EBS" in read("deploy/aws/mount-ebs.sh")
assert "StrictHostKeyChecking=yes" in read("deploy/aws/deploy-to-ec2.sh")
assert "EXPO_PUBLIC_GALLERY_PROFILE: production" in read(".github/workflows/android-release.yml")
assert "apksigner" in read("apps/gallery/scripts/sign-production-apk.sh")
print("Deployment configuration smoke checks passed")
