import { NextResponse } from 'next/server';
import * as Ably from 'ably';

export async function GET() {
  const apiKey = process.env.ABLY_API_KEY;

  if (!apiKey) {
    return NextResponse.json(
      { error: 'Brak zdefiniowanego ABLY_API_KEY na serwerze' },
      { status: 500 }
    );
  }

  const client = new Ably.Rest(apiKey);

  // Uprawnienie wyłącznie do subskrypcji jednego kanału
  const tokenRequestData = await client.auth.createTokenRequest({
    clientId: 'toilet-display-client',
    capability: {
      'toilet-channel': ['subscribe'],
    },
  });

  return NextResponse.json(tokenRequestData);
}