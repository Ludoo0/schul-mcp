Copy this folder to secrets/ (ignored by git and by the Docker build) and fill the files:

  master_key     ≥ 32 random characters – encrypts all stored credentials. Generate: openssl rand -hex 32
                 Back it up separately from the data volume: without it the database is useless,
                 with it (and the database) all stored school credentials can be decrypted.
  mcp_api_key    optional static admin key (≥ 32 characters) for Claude Code / automation of the owner.
                 Generate: openssl rand -hex 32. Leave the file empty to disable.

Optional owner accounts (the owner can also connect via OAuth like everybody else):
  untis_qr_url   the untis://setschool?… link from the Untis Mobile QR code
  itsl_password  itslearning password of the owner (with ITSL_BASE_URL and ITSL_USERNAME in .env)
