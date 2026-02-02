import { BunRequest } from 'bun';
import type { Database } from 'bun:sqlite';

// #region DNS Protocol Interfaces

export interface DnsHeader {
  id: number; // Transaction ID (2 bytes)
  flags: number; // Flags field (2 bytes)
  qdcount: number; // Question count
  ancount: number; // Answer count
  nscount: number; // Authority count
  arcount: number; // Additional count
}

export interface DnsQuestion {
  name: string; // Decoded domain name (e.g., "example.com")
  type: number; // Query type: 1=A, 28=AAAA, 5=CNAME, 16=TXT
  class: number; // Query class (usually 1 for IN/Internet)
}

export interface DnsRecord {
  type: string; // Record type: "A", "AAAA", "CNAME", "TXT"
  ttl: number; // Time to live in seconds
  ip?: string; // For A/AAAA records (e.g., "192.0.2.1", "2001:db8::1")
  cname?: string; // For CNAME records (e.g., "target.example.com")
  text?: string; // For TXT records
}

// #region Base64URL Utilities

export function decodeBase64Url(input: string): Uint8Array {
  let padded = input;
  while (padded.length % 4 !== 0) {
    padded += '=';
  }
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/');
  const buffer = Buffer.from(base64, 'base64');
  return new Uint8Array(buffer);
}

// #region DNS Name Encoding/Decoding

export function decodeDnsName(
  buffer: Uint8Array,
  offset: number,
): {
  name: string;
  offset: number;
} {
  const labels: string[] = [];
  let currentOffset = offset;

  while (currentOffset < buffer.length) {
    const length = buffer[currentOffset];

    if (length === 0) {
      currentOffset++;
      break;
    }

    if ((length & 0xc0) === 0xc0) {
      const pointer = ((length & 0x3f) << 8) | buffer[currentOffset + 1];
      const { name: compressedName } = decodeDnsName(buffer, pointer);
      labels.push(compressedName);
      currentOffset += 2;
      break;
    }

    currentOffset++;
    if (currentOffset + length > buffer.length) {
      throw new Error('Invalid DNS name encoding');
    }

    const label = new TextDecoder().decode(buffer.slice(currentOffset, currentOffset + length));
    labels.push(label);
    currentOffset += length;
  }

  return {
    name: labels.join('.'),
    offset: currentOffset,
  };
}

export function encodeDnsName(name: string): Uint8Array {
  const labels = name.split('.');
  const parts: number[] = [];

  for (const label of labels) {
    if (label.length === 0) continue;
    if (label.length > 63) {
      throw new Error('DNS label too long');
    }

    parts.push(label.length);
    const encoded = new TextEncoder().encode(label);
    for (const byte of encoded) {
      parts.push(byte);
    }
  }

  parts.push(0);
  return new Uint8Array(parts);
}

export function expandIPv6(ip: string): string {
  if (ip.includes('::')) {
    const [left, right] = ip.split('::');
    const leftParts = left ? left.split(':') : [];
    const rightParts = right ? right.split(':') : [];
    const missingCount = 8 - leftParts.length - rightParts.length;
    const middle = Array(missingCount).fill('0000');
    return [...leftParts, ...middle, ...rightParts].map((p) => p.padStart(4, '0')).join(':');
  }
  return ip
    .split(':')
    .map((p) => p.padStart(4, '0'))
    .join(':');
}

// #region DNS Query Parsing

export function parseDnsQuery(queryBytes: Uint8Array): {
  header: DnsHeader;
  question: DnsQuestion;
  rawQuestion: Uint8Array;
} | null {
  try {
    if (queryBytes.length < 12) {
      return null;
    }

    const header: DnsHeader = {
      id: (queryBytes[0] << 8) | queryBytes[1],
      flags: (queryBytes[2] << 8) | queryBytes[3],
      qdcount: (queryBytes[4] << 8) | queryBytes[5],
      ancount: (queryBytes[6] << 8) | queryBytes[7],
      nscount: (queryBytes[8] << 8) | queryBytes[9],
      arcount: (queryBytes[10] << 8) | queryBytes[11],
    };

    if (header.qdcount !== 1) {
      return null;
    }

    const questionStartOffset = 12;
    const { name, offset } = decodeDnsName(queryBytes, questionStartOffset);

    if (offset + 4 > queryBytes.length) {
      return null;
    }

    const type = (queryBytes[offset] << 8) | queryBytes[offset + 1];
    const qclass = (queryBytes[offset + 2] << 8) | queryBytes[offset + 3];

    const questionEndOffset = offset + 4;
    const rawQuestion = queryBytes.slice(questionStartOffset, questionEndOffset);

    return {
      header,
      question: { name, type, class: qclass },
      rawQuestion,
    };
  } catch (error) {
    console.error('DNS parsing error:', error);
    return null;
  }
}

// #region KV Lookup Helpers

export function getQueryTypeName(type: number): string | null {
  const types: Record<number, string> = {
    1: 'A',
    28: 'AAAA',
    5: 'CNAME',
    16: 'TXT',
  };
  return types[type] || null;
}

export function constructKvKey(hostname: string, queryType: number): string | null {
  const typeName = getQueryTypeName(queryType);
  if (!typeName) {
    return null;
  }
  return `${hostname}_${typeName}`;
}

export function lookupDnsRecord(
  db: Database,
  apiKey: string,
  hostname: string,
  queryType: number,
  getValue: (db: Database, apiKey: string, key: string) => string | null,
): DnsRecord | null {
  const kvKey = constructKvKey(hostname, queryType);
  if (!kvKey) {
    return null;
  }

  const jsonValue = getValue(db, apiKey, kvKey);
  if (!jsonValue) {
    return null;
  }

  try {
    const record = JSON.parse(jsonValue) as DnsRecord;
    return record;
  } catch (error) {
    console.error('Failed to parse DNS record JSON:', error);
    return null;
  }
}

// #region DNS Response Building

export function buildResponseFlags(rcode: number): number {
  return 0x8180 | (rcode & 0x0f);
}

export function buildDnsHeader(
  id: number,
  flags: number,
  qdcount: number,
  ancount: number,
  nscount: number,
  arcount: number,
): Uint8Array {
  const header = new Uint8Array(12);

  header[0] = (id >> 8) & 0xff;
  header[1] = id & 0xff;
  header[2] = (flags >> 8) & 0xff;
  header[3] = flags & 0xff;
  header[4] = (qdcount >> 8) & 0xff;
  header[5] = qdcount & 0xff;
  header[6] = (ancount >> 8) & 0xff;
  header[7] = ancount & 0xff;
  header[8] = (nscount >> 8) & 0xff;
  header[9] = nscount & 0xff;
  header[10] = (arcount >> 8) & 0xff;
  header[11] = arcount & 0xff;

  return header;
}

export function buildServFailResponse(transactionId: number): Uint8Array {
  const flags = 0x8182;
  const header = buildDnsHeader(transactionId, flags, 0, 0, 0, 0);
  return header;
}

// #region RDATA Encoders

export function encodeARecord(ip: string): Uint8Array {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => p < 0 || p > 255)) {
    throw new Error('Invalid IPv4 address');
  }
  return new Uint8Array(parts);
}

export function encodeAAAARecord(ip: string): Uint8Array {
  const expandedIp = expandIPv6(ip);
  const parts = expandedIp.split(':');
  if (parts.length !== 8) {
    throw new Error('Invalid IPv6 address');
  }

  const bytes: number[] = [];
  for (const part of parts) {
    const value = parseInt(part, 16);
    bytes.push((value >> 8) & 0xff);
    bytes.push(value & 0xff);
  }
  return new Uint8Array(bytes);
}

export function encodeCNAMERecord(cname: string): Uint8Array {
  return encodeDnsName(cname);
}

export function encodeTXTRecord(text: string): Uint8Array {
  const encoded = new TextEncoder().encode(text);
  if (encoded.length > 255) {
    throw new Error('TXT record too long');
  }

  const result = new Uint8Array(encoded.length + 1);
  result[0] = encoded.length;
  result.set(encoded, 1);
  return result;
}

export function buildDnsAnswer(
  name: Uint8Array,
  type: number,
  qclass: number,
  ttl: number,
  rdata: Uint8Array,
): Uint8Array {
  const answer: number[] = [];

  for (const byte of name) {
    answer.push(byte);
  }

  answer.push((type >> 8) & 0xff);
  answer.push(type & 0xff);
  answer.push((qclass >> 8) & 0xff);
  answer.push(qclass & 0xff);
  answer.push((ttl >> 24) & 0xff);
  answer.push((ttl >> 16) & 0xff);
  answer.push((ttl >> 8) & 0xff);
  answer.push(ttl & 0xff);
  answer.push((rdata.length >> 8) & 0xff);
  answer.push(rdata.length & 0xff);

  for (const byte of rdata) {
    answer.push(byte);
  }

  return new Uint8Array(answer);
}

export function buildDnsResponse(
  parsedQuery: { header: DnsHeader; question: DnsQuestion; rawQuestion: Uint8Array },
  record: DnsRecord | null,
): Uint8Array {
  const { header, question, rawQuestion } = parsedQuery;

  const rcode = record ? 0 : 3;
  const ancount = record ? 1 : 0;

  const responseFlags = buildResponseFlags(rcode);
  const responseHeader = buildDnsHeader(header.id, responseFlags, 1, ancount, 0, 0);

  const parts: Uint8Array[] = [responseHeader, rawQuestion];

  if (record) {
    const encodedName = encodeDnsName(question.name);
    let rdata: Uint8Array;

    switch (question.type) {
      case 1:
        if (!record.ip) throw new Error('Missing IP for A record');
        rdata = encodeARecord(record.ip);
        break;
      case 28:
        if (!record.ip) throw new Error('Missing IP for AAAA record');
        rdata = encodeAAAARecord(record.ip);
        break;
      case 5:
        if (!record.cname) throw new Error('Missing CNAME for CNAME record');
        rdata = encodeCNAMERecord(record.cname);
        break;
      case 16:
        if (!record.text) throw new Error('Missing text for TXT record');
        rdata = encodeTXTRecord(record.text);
        break;
      default:
        throw new Error('Unsupported query type');
    }

    const answer = buildDnsAnswer(encodedName, question.type, question.class, record.ttl, rdata);
    parts.push(answer);
  }

  const totalLength = parts.reduce((sum, part) => sum + part.length, 0);
  const response = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    response.set(part, offset);
    offset += part.length;
  }

  return response;
}

// #region HTTP Response Helper

export function dnsResponse(dnsMessage: Uint8Array, status: number, corsHeaders: HeadersInit): Response {
  return new Response(dnsMessage.buffer as ArrayBuffer, {
    status,
    headers: {
      'Content-Type': 'application/dns-message',
      ...corsHeaders,
    },
  });
}

// #region Main DoH Request Handler

export async function handleDnsQuery(
  req: BunRequest,
  method: 'GET' | 'POST',
  utils: {
    db: Database;
    apiKeys: Set<string>;
    getValue: (db: Database, apiKey: string, key: string) => string | null;
    getCorsHeaders: () => HeadersInit;
    errorResponse: (message: string, status?: number) => Response;
  },
): Promise<Response> {
  try {
    const { db, apiKeys, getValue, getCorsHeaders, errorResponse } = utils;
    const { apiKey } = req.params;

    if (!apiKeys.has(apiKey)) {
      return errorResponse('Invalid API key', 401);
    }

    let queryBytes: Uint8Array;
    try {
      if (method === 'GET') {
        const url = new URL(req.url);
        const dnsParam = url.searchParams.get('dns');
        if (!dnsParam) {
          return errorResponse('Missing dns query parameter', 400);
        }
        queryBytes = decodeBase64Url(dnsParam);
      } else {
        const arrayBuffer = await req.arrayBuffer();
        if (arrayBuffer.byteLength === 0) {
          return errorResponse('Empty request body', 400);
        }
        queryBytes = new Uint8Array(arrayBuffer);
      }
    } catch (error) {
      return errorResponse('Invalid DNS query encoding', 400);
    }

    const parsedQuery = parseDnsQuery(queryBytes);
    if (!parsedQuery) {
      const servFail = buildServFailResponse(0);
      return dnsResponse(servFail, 200, getCorsHeaders());
    }

    const record = lookupDnsRecord(db, apiKey, parsedQuery.question.name, parsedQuery.question.type, getValue);

    const dnsMessage = buildDnsResponse(parsedQuery, record);
    return dnsResponse(dnsMessage, 200, getCorsHeaders());
  } catch (error) {
    console.error('Error in DNS query handler:', error);
    return utils.errorResponse('Internal server error', 500);
  }
}
