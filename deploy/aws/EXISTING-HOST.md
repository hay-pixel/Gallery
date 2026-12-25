# Existing EC2 migration (do not run the fresh-host installer)

The user's existing running EC2 is a shared/legacy deployment. A read-only SSM inventory confirmed an Ubuntu 26.04 x86-64 host with Node 22, Python 3.12 and Python 3.12 venv installed; live Nginx owns 80/443, MySQL is active, and Gallery's current API 3000, gateway 8002 and Docker Ollama 11434 all answer local probes. Existing Gallery code and state live on the root volume. The root disk is encrypted EBS, but no dedicated data disk is attached. Confirm Node is loopback-bound and administrative access is restricted before activation. An existing Nginx HTTPS virtual host may be reusable after validating ownership, certificate and route. Do not introduce Caddy, replace Nginx, restart unrelated containers, wipe data or change security groups automatically.

## Stage a release without switching services

```bash
# On the existing EC2 with an independently checked checkout of this branch:
sudo bash deploy/aws/stage-existing-ec2.sh
```

This only stages isolated code and dependency/build output under /opt/gallery/releases and prints its path. It does not switch current services, install global packages, change proxy/firewall, touch databases/state or create cloud resources. It requires preinstalled Node 22, pnpm 9.12.0, Python 3.12 venv and adequate free root disk. Building CPU Torch packages may consume several GiB. Stage only after operator approval; inspect actual output and CI results.

## Planned maintenance and activation (operator approval required)

1. Verify the original EC2 instance still belongs to the correct AWS project and record the actual Elastic IP, existing Nginx host and external TLS health, all active services and current resource usage. Check whether any other app shares MySQL, Nginx or Ollama. Do not publish the live address, secret values or SSH configuration to the public repository.
2. Agree on data volume size/cost, attach encrypted gp3 in the same AZ. Take a snapshot and a portable MySQL backup (including required account recovery), plus offline SQLite/Analysis/uploads/imports and root-owned env/service/proxy config. Review stop/start downtime, confirm database ownership, and verify backup integrity off host.
3. With Gallery stopped, mount the new volume at a staging mountpoint, copy existing Gallery state preserving owners and verify counts/checksums; preserve the old root copy. Only switch /var/lib/gallery after verifying the copied state. Never mount over a populated directory. MySQL data migration on a shared server requires a planned full MySQL maintenance window, or a dedicated Gallery-only database; do not use the fresh-host script blindly. Reuse existing DB and JWT secrets; never overwrite encrypted OAuth refresh-token keys. Docker Ollama currently owns port 11434; retain it and record its model volume, not a second daemon.
4. Configure /etc/gallery/gallery-web.env in a protected editor: keep existing DATABASE_URL, JWT_SECRET, OAuth credentials; add GALLERY_DEPLOYMENT_PROFILE=production, HOST=127.0.0.1, PORT=3000, AI_GATEWAY_URL=http://127.0.0.1:8002, GALLERY_PUBLIC_ORIGIN=https://approved-host, GALLERY_WEB_RETURN_ORIGINS=https://approved-host, random GALLERY_ENROLLMENT_CODE (at least 32 chars). Keep the old file as a mode-0600 backup; review migration of any previous owner keys before enabling the single-operator session policy.
5. Apply reviewed Drizzle migrations on staged build using root-injected existing DB configuration. After snapshot and operator authorization, create the current code symlink and update ONLY Gallery's two services to point to it (see gallery-web.service/gallery-ai.service). Maintain dependencies on approved storage mounts. Do not install ollama.service or Caddy on this host; retain the verified Nginx virtual host and validated TLS. Test Nginx config before reload only if necessary. Keep previous service units and release available for rollback.
6. Verify Gallery API DB-aware health, private AI health, actual model availability, Nginx external HTTPS, ports, operator enrollment, Drive OAuth, and physical APK. Restore prior code/env/units and only compatible DB state on failure. Restrict public SSH after confirming SSM access and user approval; do not lock out the operator.

The optional new-host CloudFormation template and installer are a separate path. No existing host mutation was performed during readiness inventory.
