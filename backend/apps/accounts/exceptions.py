from rest_framework.views import exception_handler


def custom_exception_handler(exc, context):
    response = exception_handler(exc, context)
    if response is not None:
        if isinstance(response.data, dict):
            if "detail" not in response.data:
                response.data = {
                    "detail": "Permintaan tidak valid.",
                    "errors": response.data,
                }
        elif isinstance(response.data, list):
            response.data = {"detail": str(response.data[0]), "errors": response.data}
    return response
