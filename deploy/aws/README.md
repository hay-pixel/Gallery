# Gallery AWS production profile

Target: AWS project ollamabinsaden, Sydney ap-southeast-2. Ubuntu 24.04 x86-64 dedicated EC2 host, encrypted dedicated EBS; optional local development remains independent.

Start with [deployment runbook](DEPLOYMENT.md). The sole supported installer is root install-on-ec2.sh; bootstrap.sh delegates to it. Node port 3000, Python production port 8002, Ollama port 11434, MySQL 3306 are private. Caddy terminates HTTPS. The local Docker/Python default remains 8000 where applicable.

Use the existing approved EC2 host where possible. Optional infrastructure.yaml describes a new host, encrypted volume, stable public IP and narrow security group; it provisions nothing by itself.

**Existing/shared EC2:** read [existing-host migration](EXISTING-HOST.md) instead of the fresh-host installer. The latter intentionally refuses to take over a running Nginx or legacy Gallery installation.
