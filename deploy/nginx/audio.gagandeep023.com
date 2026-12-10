# audio.gagandeep023.com — Audio Enhancer
#
# A purely static site: no backend, no /api proxy. Every stage of the audio
# pipeline runs in the visitor's browser, so nginx only has to serve files.
#
# Install:
#   sudo cp audio-security-headers.conf /etc/nginx/snippets/
#   sudo cp audio.gagandeep023.com /etc/nginx/sites-available/
#   sudo ln -s /etc/nginx/sites-available/audio.gagandeep023.com \
#              /etc/nginx/sites-enabled/audio.gagandeep023.com
#   sudo nginx -t && sudo systemctl reload nginx
#   sudo certbot --nginx -d audio.gagandeep023.com --non-interactive --agree-tos --redirect
#
# certbot rewrites this file in place, adding the listen 443 / ssl_* lines and
# a second server block that 301s port 80. Those are not reproduced here.
#
# Unlike the portfolio vhost, this one IS a proper symlink into sites-enabled,
# matching the redmarch / blog / pdf vhosts.

server {
    listen 80;
    listen [::]:80;
    server_name audio.gagandeep023.com;

    root /root/apps/audio-enhancer/dist;
    index index.html;

    # The ffmpeg core alone is 32 MB.
    sendfile on;
    tcp_nopush on;

    # Pre-compressed .gz files come from scripts/precompress.mjs at build
    # time. Compressing a 32 MB wasm on every request would burn CPU for a
    # result that never changes. Measured: 32 MB -> 10.3 MB on the wire.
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

    # NO `types { ... }` block here, deliberately. An nginx types block
    # REPLACES the inherited MIME map rather than extending it, so declaring
    # just `application/wasm wasm;` served every other file — index.html
    # included — as application/octet-stream. With nosniff set, Chrome then
    # refused to render the page at all and aborted the navigation, while
    # curl reported a clean 200 because it ignores content types.
    # nginx >= 1.21 already maps wasm correctly in the stock mime.types.

    include /etc/nginx/snippets/audio-security-headers.conf;

    # Vite fingerprints these filenames, so they can never go stale.
    location /assets/ {
        access_log off;
        add_header Cache-Control "public, max-age=31536000, immutable";
        include /etc/nginx/snippets/audio-security-headers.conf;
        try_files $uri =404;
    }

    # The ffmpeg core is versioned by its own release, not by a content
    # hash, so it gets a long but not infinite life.
    location /ffmpeg/ {
        access_log off;
        add_header Cache-Control "public, max-age=2592000";
        include /etc/nginx/snippets/audio-security-headers.conf;
        try_files $uri =404;
    }

    # The voice-conversion ONNX graphs, served from outside dist/ on purpose:
    # the app deploy rsyncs dist with --delete, so models kept there would be
    # wiped and re-uploaded on every deploy of an unrelated CSS change.
    #
    # Not gzipped. They are float32 weights, which compress by a few percent,
    # and the .gz twins would cost another 131 MB on a box already at 96%.
    location /models/ {
        alias /root/apps/audio-enhancer/models/;
        access_log off;
        gzip off;
        default_type application/octet-stream;
        add_header Cache-Control "public, max-age=31536000, immutable";
        include /etc/nginx/snippets/audio-security-headers.conf;
        try_files $uri =404;
    }

    # index.html must never be cached, or a deploy leaves visitors pointing
    # at asset hashes that no longer exist.
    location = /index.html {
        add_header Cache-Control "no-cache, must-revalidate";
        include /etc/nginx/snippets/audio-security-headers.conf;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
