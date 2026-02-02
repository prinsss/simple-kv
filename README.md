# simple-kv

A lightweight HTTP-based key-value store built with Bun, SQLite, and TypeScript.

Useful for storing small pieces of data in scripts, automation tasks, or lightweight applications.

Also come with a simple DNS over HTTPS (DoH) endpoint that could be used as private DDNS.

## Setup

```bash
cp .env.example .env
sed -i "s/API_KEYS=.*/API_KEYS=$(openssl rand -hex 16)/g" .env
bun run main.ts
```

Or run with Docker:

```bash
docker compose up -d
```

## API Usage

Replace `YOUR_API_KEY` with your actual API key from the `.env` file.

### Get a value

```bash
# Plain text
# Output: myvalue
curl http://localhost:6000/api/YOUR_API_KEY/get/mykey

# JSON
# Output: {"value":"myvalue"}
curl -H "Accept: application/json" http://localhost:6000/api/YOUR_API_KEY/get/mykey
```

### Set a value (GET method)

```bash
# Output: OK
curl http://localhost:6000/api/YOUR_API_KEY/set/mykey/myvalue
```

### Set a value (POST method)

```bash
# Plain text
# Output: OK
curl -X POST http://localhost:6000/api/YOUR_API_KEY/set/mykey -d "myvalue"

# JSON
# Output: OK
curl -X POST http://localhost:6000/api/YOUR_API_KEY/set/mykey \
  -H "Content-Type: application/json" \
  -d '{"value":"myvalue"}'
```

## Configuration

All configuration is done via environment variables in the `.env` file:

- `API_KEYS` - Comma-separated list of API keys (required)
- `PORT` - Server port (default: 6000)
- `HOSTNAME` - Server hostname (default: 0.0.0.0)
- `DB_PATH` - SQLite database path (default: ./data/kv.db)
- `MAX_KEY_LENGTH` - Maximum key length in bytes (default: 64)
- `MAX_VALUE_LENGTH` - Maximum value length in bytes (default: 1048576)

Each API key has completely isolated storage. Keys and values created with one API key cannot be accessed by another API key.

## DNS over HTTPS (DoH) Endpoint

A RFC 8484-compliant DoH endpoint that serves DNS records from the key-value store.

### Supported Record Types

`A`, `AAAA`, `CNAME`, and `TXT` records are supported.

### Set a DNS Record

DNS records are stored using the key format `{hostname}_{recordType}` with JSON values:

```bash
# A record
curl -X POST http://localhost:6000/api/YOUR_API_KEY/set/www.example.com_A \
  -d '{"type":"A","ip":"192.168.1.100","ttl":3600}'

# AAAA record
curl -X POST http://localhost:6000/api/YOUR_API_KEY/set/www.example.com_AAAA \
  -d '{"type":"AAAA","ip":"2001:db8::1","ttl":3600}'

# CNAME record
curl -X POST http://localhost:6000/api/YOUR_API_KEY/set/www.example.com_CNAME \
  -d '{"type":"CNAME","cname":"example.org","ttl":3600}'

# TXT record
curl -X POST http://localhost:6000/api/YOUR_API_KEY/set/www.example.com_TXT \
  -d '{"type":"TXT","text":"v=spf1 mx ~all","ttl":3600}'
```

### Query DNS Records

The DoH endpoint is available at `/api/:apiKey/dns-query` and supports both GET and POST methods.

```bash
# q: https://github.com/natesales/q
q @http://localhost:6000/api/YOUR_API_KEY/dns-query A www.example.com

# Using GET method
# Base64 encoded DNS wire format for query: www.example.com A
curl 'http://localhost:6000/api/YOUR_API_KEY/dns-query?dns=q80BAAABAAAAAAAAA3d3dwdleGFtcGxlA2NvbQAAAQAB'

# Using POST method
echo -n 'q80BAAABAAAAAAAAA3d3dwdleGFtcGxlA2NvbQAAAQAB' | base64 --decode | curl -X POST \
  --header 'Content-Type: application/dns-message' \
  --data-binary @- http://localhost:6000/api/YOUR_API_KEY/dns-query --output - | \
    hexdump -C

# Get raw value
# Output: {"type":"AAAA","ip":"2001:db8::1","ttl":3600}
curl http://localhost:6000/api/YOUR_API_KEY/get/www.example.com_AAAA
```

## Acknowledgements

This project is inspired by this [thread](https://www.v2ex.com/t/1182396).

## License

MIT
