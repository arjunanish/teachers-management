import threading

_request_local = threading.local()


def get_current_request():
    """Returns the current HttpRequest bound to this worker thread, or None."""
    return getattr(_request_local, 'request', None)


class CurrentRequestMiddleware:
    """Binds the active HttpRequest to thread-local storage for department context lookup."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        _request_local.request = request
        try:
            return self.get_response(request)
        finally:
            _request_local.request = None
