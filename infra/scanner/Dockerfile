# Vardren's virus scanner: ClamAV behind a small private web service. Deployed by infra/scanner.sh as its own Cloud Run service that only
# the company service's account can call. Files are streamed to it, scanned in memory, and nothing is kept.
FROM clamav/clamav-debian:stable
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
# Signatures are fetched when the image is built, so a new instance can scan at once; freshclam keeps them current while it runs.
RUN freshclam --stdout || true
COPY server.py /scanner/server.py
COPY start.sh /scanner/start.sh
RUN chmod +x /scanner/start.sh
ENTRYPOINT ["/scanner/start.sh"]
