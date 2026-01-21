# simple-kv

A lightweight HTTP-based key-value store built with Bun, SQLite, and TypeScript.

Useful for storing small pieces of data in scripts, automation tasks, or lightweight applications.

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

## Acknowledgements

This project is inspired by this [thread](https://www.v2ex.com/t/1182396).

## License

MIT
