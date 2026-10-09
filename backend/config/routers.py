from rest_framework.routers import SimpleRouter

class NoSuffixRouter(SimpleRouter):
    include_format_suffixes = False