#!/bin/bash

# Configuration
API_URL="${DDNS_API_URL:-http://localhost:6000}"
API_KEY="${DDNS_API_KEY}"
HOSTNAME="${DDNS_HOSTNAME:-my-device.privateddns.home.arpa}"
TTL="${DDNS_TTL:-1800}"
INTERFACE="${DDNS_INTERFACE:-en0}"

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1"
}

if [ -z "$API_KEY" ]; then
    log "Error: DDNS_API_KEY environment variable is not set"
    log "Usage: DDNS_API_URL=<api_url> DDNS_API_KEY=<api_key> DDNS_HOSTNAME=<hostname> DDNS_TTL=<ttl> DDNS_INTERFACE=<interface> ./update-ipv6-ddns.sh"
    exit 1
fi

# Get IPv6 addresses from the interface
get_public_ipv6() {
    ifconfig "$INTERFACE" 2>/dev/null | grep 'inet6' | awk '{print $2}' | while read -r addr; do
        addr="${addr%%\%*}"

        if [[ "$addr" =~ ^fe80: ]]; then continue; fi
        if [[ "$addr" =~ ^f[cd][0-9a-f]{2}: ]]; then continue; fi
        if [[ "$addr" == "::1" ]]; then continue; fi

        echo "$addr"
        return 0
    done
}

# Main script
echo "Getting public IPv6 address from interface $INTERFACE..."

IPV6_ADDR=$(get_public_ipv6)

if [ -z "$IPV6_ADDR" ]; then
    echo "Error: No public IPv6 address found on interface $INTERFACE"
    echo "Available addresses:"
    ifconfig "$INTERFACE" 2>/dev/null | grep 'inet6' || echo "  Interface $INTERFACE not found or has no IPv6 addresses"
    exit 1
fi

echo "Found public IPv6 address: $IPV6_ADDR"

JSON_PAYLOAD=$(cat <<EOF
{"type":"AAAA","ip":"$IPV6_ADDR","ttl":$TTL}
EOF
)

echo "Updating DDNS record for $HOSTNAME..."

RESPONSE=$(curl -s -w "\n%{http_code}" -X POST \
    "$API_URL/api/$API_KEY/set/${HOSTNAME}_AAAA" \
    -d "$JSON_PAYLOAD")

HTTP_CODE=$(echo "$RESPONSE" | tail -n1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" -eq 200 ]; then
    echo "✓ DDNS record updated successfully"
    echo "  Hostname: $HOSTNAME"
    echo "  IPv6: $IPV6_ADDR"
    echo "  TTL: $TTL seconds"
    exit 0
else
    echo "✗ Failed to update DDNS record (HTTP $HTTP_CODE)"
    echo "  Response: $BODY"
    exit 1
fi
