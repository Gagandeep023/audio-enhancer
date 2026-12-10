# audio.gagandeep023.com — Audio Enhancer
#
# A purely static site: no backend, no /api proxy. Every stage of the audio
# pipeline runs in the visitor's browser, so nginx only has to serve files.
#
# Install (see deploy/README.md for the full recipe):
#   sudo cp audio.gagandeep023.com /etc/nginx/sites-available/
#   sudo ln -s /etc/nginx/sites-available/audio.gagandeep023.com \
#              /etc/nginx/sites-enabled/audio.gagandeep023.com
#   sudo nginx -t && sudo systemctl reload nginx
#   sudo certbot --nginx -d audio.gagandeep023.com --non-interactive --agree-tos --redirect
#
# Unlike the portfolio vhost, this one IS a proper symlink, matching the
# redmarch / blog / pdf vhosts.

server {
    listen 80;
    listen [::]:80;
    server_name audio.gagandeep023.com;

    root /root/apps/audio-enhancer/dist;
    index index.html;

    # The ffmpeg core alone is 32 MB. Without this nginx would refuse to
    # serve it in one response on some configurations.
    sendfile on;
    tcp_nopush on;

    # Pre-compressed .gz files come from scripts/precompress.mjs at build
    # time. Compressing a 32 MB wasm on every request would burn CPU for a
    # result that never changes.
    gzip_static on;

    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_proxied any;
    gzip_types
        text/plain
        text/css
        text/javascript
        application/javascript
        application/json
        application/wasm
        image/svg+xml;

    # Older nginx mime.types has no entry for wasm, and the browser refuses
    # to stream-compile a module served as octet-stream.
    types {
        application/wasm wasm;
    }

    # Vite fingerprints these filenames, so they can never go stale.
    location /assets/ {
        access_log off;
        add_header Cache-Control "public, max-age=31536000, immutable";
        try_files $uri =404;
    }

    # The ffmpeg core is versioned by its own release, not by a content
    # hash, so it gets a long but not infinite life.
    location /ffmpeg/ {
        access_log off;
        add_header Cache-Control "public, max-age=2592000";
        try_files $uri =404;
    }

    # index.html must never be cached, or a deploy leaves visitors pointing
    # at asset hashes that no longer exist.
    location = /index.html {
        add_header Cache-Control "no-cache, must-revalidate";
    }

    location / {
        try_files $uri $uri/ /index.html;
    }

    # No third-party anything: the page loads only its own origin. Stated
    # here as well as in the marketing copy, so the claim is enforced.
    add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "microphone=(self), camera=(), geolocation=()" always;
}
