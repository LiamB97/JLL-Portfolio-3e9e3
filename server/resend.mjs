const payload = ({from, to, subject, text}) => ({from, to: [to], subject, text});

async function resendRequest(apiKey, path, key, body, fetchEmail) {
  const response = await fetchEmail(`https://api.resend.com/emails${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) throw Error(`Email provider returned ${response.status}`);
  return response;
}

export function resendMailer(apiKey, category, fetchEmail = fetch) {
  return email => resendRequest(apiKey, '', `${category}/${email.id}`, payload(email), fetchEmail);
}

export async function sendResendExamples(apiKey, id, messages, fetchEmail = fetch) {
  const response = await resendRequest(apiKey, '/batch', `stock-examples/${id}`, messages.map(payload), fetchEmail);
  const result = await response.json();
  if (result.data?.length !== messages.length) throw Error('Email provider did not accept every example.');
  return result.data.length;
}
