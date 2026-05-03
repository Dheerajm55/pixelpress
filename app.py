import os
import io
import base64
import uuid
import zipfile
from flask import Flask, render_template, request, jsonify, send_file
from PIL import Image
from werkzeug.utils import secure_filename

# ── App Setup ────────────────────────────────────────────────────────────────
app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 50 * 1024 * 1024  # 50 MB

# /tmp works on Vercel serverless + local dev
UPLOAD_DIR    = '/tmp/px_uploads'
COMPRESS_DIR  = '/tmp/px_compressed'
os.makedirs(UPLOAD_DIR,   exist_ok=True)
os.makedirs(COMPRESS_DIR, exist_ok=True)

ALLOWED_EXT = {'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tiff', 'gif'}

# ── Helpers ──────────────────────────────────────────────────────────────────
def allowed(filename):
    return '.' in filename and filename.rsplit('.', 1)[1].lower() in ALLOWED_EXT


def human_size(b):
    if b < 1024:        return f"{b} B"
    if b < 1_048_576:   return f"{b/1024:.1f} KB"
    return f"{b/1_048_576:.2f} MB"


def to_base64_preview(img_bytes, max_px=800):
    """Resize image for inline preview and return a data-URI string."""
    img = Image.open(io.BytesIO(img_bytes))
    if img.mode not in ('RGB', 'RGBA', 'L'):
        img = img.convert('RGB')
    img.thumbnail((max_px, max_px), Image.LANCZOS)
    buf = io.BytesIO()
    if img.mode == 'RGBA':
        img.save(buf, 'PNG')
        mime = 'image/png'
    else:
        if img.mode == 'L':
            img = img.convert('RGB')
        img.save(buf, 'JPEG', quality=75)
        mime = 'image/jpeg'
    return f"data:{mime};base64,{base64.b64encode(buf.getvalue()).decode()}"


def compress_image(path, quality=85, fmt='JPEG', resize_pct=100,
                   max_w=None, max_h=None, grayscale=False, strip_meta=True):
    """
    Open *path*, apply all transformations, return
    (compressed_bytes, orig_size, comp_size, orig_info, comp_info).
    """
    orig_size = os.path.getsize(path)
    img = Image.open(path)
    orig_info = {'width': img.width, 'height': img.height,
                 'mode': img.mode, 'format': img.format or '?'}

    # ── Colour-mode normalisation ────────────────────────────────────────────
    if fmt == 'JPEG':
        if img.mode in ('RGBA', 'P', 'LA'):
            bg = Image.new('RGB', img.size, (255, 255, 255))
            if img.mode == 'P':
                img = img.convert('RGBA')
            bg.paste(img, mask=img.split()[-1] if img.mode in ('RGBA','LA') else None)
            img = bg
        elif img.mode != 'RGB':
            img = img.convert('RGB')
    elif fmt == 'PNG':
        pass   # PNG handles everything
    elif fmt == 'WEBP':
        if img.mode not in ('RGB', 'RGBA'):
            img = img.convert('RGB')

    # ── Grayscale ────────────────────────────────────────────────────────────
    if grayscale:
        img = img.convert('L')
        if fmt == 'JPEG':
            img = img.convert('RGB')

    # ── Resize by percentage ─────────────────────────────────────────────────
    if resize_pct and resize_pct != 100:
        nw = max(1, int(img.width  * resize_pct / 100))
        nh = max(1, int(img.height * resize_pct / 100))
        img = img.resize((nw, nh), Image.LANCZOS)

    # ── Max-dimension clamp ──────────────────────────────────────────────────
    if max_w or max_h:
        img.thumbnail((max_w or img.width, max_h or img.height), Image.LANCZOS)

    # ── Save to buffer ───────────────────────────────────────────────────────
    buf = io.BytesIO()
    kwargs = {'format': fmt}
    if fmt in ('JPEG', 'WEBP'):
        kwargs.update(quality=quality, optimize=True)
        if strip_meta:
            kwargs['exif'] = b''
    elif fmt == 'PNG':
        lvl = max(0, min(9, int((100 - quality) / 11)))
        kwargs.update(compress_level=lvl, optimize=True)

    img.save(buf, **kwargs)
    comp_bytes = buf.getvalue()
    comp_info  = {'width': img.width, 'height': img.height,
                  'mode': img.mode, 'format': fmt}
    return comp_bytes, orig_size, len(comp_bytes), orig_info, comp_info


# ── Routes ────────────────────────────────────────────────────────────────────
@app.route('/')
def index():
    return render_template('index.html')


@app.route('/compress', methods=['POST'])
def compress_route():
    if 'files' not in request.files:
        return jsonify(error='No files provided'), 400

    files        = request.files.getlist('files')
    quality      = int(  request.form.get('quality',        85))
    fmt          = request.form.get('format', 'JPEG').upper()
    resize_pct   = float(request.form.get('resize_pct',    100))
    max_w_raw    = request.form.get('max_w', '').strip()
    max_h_raw    = request.form.get('max_h', '').strip()
    grayscale    = request.form.get('grayscale',    'false') == 'true'
    strip_meta   = request.form.get('strip_meta',  'true')  == 'true'

    max_w = int(max_w_raw) if max_w_raw else None
    max_h = int(max_h_raw) if max_h_raw else None

    results, errors = [], []

    for f in files:
        if not f or not f.filename:
            continue
        if not allowed(f.filename):
            errors.append({'filename': f.filename, 'error': 'Unsupported type'})
            continue
        try:
            uid      = uuid.uuid4().hex[:8]
            safe     = secure_filename(f.filename)
            in_path  = os.path.join(UPLOAD_DIR, f'{uid}_{safe}')
            f.save(in_path)

            # Original preview
            with open(in_path, 'rb') as fh:
                orig_bytes = fh.read()
            orig_preview = to_base64_preview(orig_bytes)

            # Compress
            comp_bytes, orig_sz, comp_sz, oi, ci = compress_image(
                in_path, quality=quality, fmt=fmt,
                resize_pct=resize_pct, max_w=max_w, max_h=max_h,
                grayscale=grayscale, strip_meta=strip_meta)

            # Save compressed file
            ext  = 'jpg' if fmt == 'JPEG' else fmt.lower()
            stem = os.path.splitext(safe)[0]
            out_name = f'compressed_{uid}_{stem}.{ext}'
            out_path = os.path.join(COMPRESS_DIR, out_name)
            with open(out_path, 'wb') as fh:
                fh.write(comp_bytes)

            comp_preview = to_base64_preview(comp_bytes)
            reduction    = round((1 - comp_sz / orig_sz) * 100, 1) if orig_sz else 0

            results.append({
                'filename':           safe,
                'download_id':        out_name,
                'orig_size':          orig_sz,
                'orig_size_fmt':      human_size(orig_sz),
                'comp_size':          comp_sz,
                'comp_size_fmt':      human_size(comp_sz),
                'reduction':          reduction,
                'orig_preview':       orig_preview,
                'comp_preview':       comp_preview,
                'orig_info':          oi,
                'comp_info':          ci,
            })

            os.remove(in_path)   # clean up upload immediately

        except Exception as e:
            errors.append({'filename': f.filename, 'error': str(e)})

    return jsonify(results=results, errors=errors)


@app.route('/download/<filename>')
def download(filename):
    safe = secure_filename(filename)
    path = os.path.join(COMPRESS_DIR, safe)
    if not os.path.exists(path):
        return jsonify(error='File not found'), 404
    return send_file(path, as_attachment=True, download_name=safe)


@app.route('/download-all', methods=['POST'])
def download_all():
    names = request.get_json(silent=True) or {}
    names = names.get('filenames', [])
    if not names:
        return jsonify(error='No filenames'), 400

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as zf:
        for name in names:
            p = os.path.join(COMPRESS_DIR, secure_filename(name))
            if os.path.exists(p):
                zf.write(p, arcname=name)
    buf.seek(0)
    return send_file(buf, mimetype='application/zip',
                     as_attachment=True, download_name='pixelpress_compressed.zip')


# ── Entry point ───────────────────────────────────────────────────────────────
if __name__ == '__main__':
    app.run(debug=True, port=5000)
