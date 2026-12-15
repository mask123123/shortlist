"""One Uvicorn worker for the public proxy and Railway private networking."""
import os
import socket
import sys

import uvicorn


if __name__ == "__main__":
    port = int(os.getenv("PORT", "8000"))
    options = {}
    if socket.has_dualstack_ipv6():
        options = {"family": socket.AF_INET6, "dualstack_ipv6": True}
    config = uvicorn.Config(sys.argv[1], access_log=False)
    with socket.create_server(("", port), **options) as server:
        uvicorn.Server(config).run(sockets=[server])
