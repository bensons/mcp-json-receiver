#!/bin/bash

openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout certs/server.key \
  -out certs/server.cert \
  -subj "/C=US/ST=State/L=City/O=Organization/CN=localhost"

echo "Self-signed certificates generated in certs/ directory"
