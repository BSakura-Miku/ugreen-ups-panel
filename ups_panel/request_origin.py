"""Browser write guards shared by the panel settings routes."""
from urllib.parse import urlsplit


def is_json_write(request, marker):
    return (request.headers.get(marker) == '1' and
            request.headers.get('content-type', '').split(';', 1)[0].strip().lower() == 'application/json')


def is_panel_origin(request):
    if request.headers.get('sec-fetch-site') in ('cross-site', 'same-site'):
        return False
    origin = request.headers.get('origin')
    if origin is None:
        return True
    host = request.headers.get('host', '')
    try:
        parsed = urlsplit(origin)
        # Compare the external authority. HTTPS may terminate at a local proxy.
        return bool(host and parsed.netloc.casefold() == host.casefold()
                    and parsed.scheme in ('http', 'https')
                    and parsed.username is None and parsed.password is None
                    and parsed.path in ('', '/') and not parsed.query and not parsed.fragment)
    except ValueError:
        return False
