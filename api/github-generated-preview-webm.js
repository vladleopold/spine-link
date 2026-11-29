export default async function handler(request, response) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    return response.status(405).send('Method not allowed');
  }

  const id = String(request.query?.id || '').trim();
  if (!/^[a-z0-9][a-z0-9._-]{0,180}$/i.test(id)) return response.status(400).send('Invalid preview id');

  // The disabled WebM and thumbnail paths share this single route so both
  // legacy URLs keep a deterministic 404 without consuming separate functions.
  const format = String(request.query?.format || 'webm').toLowerCase();
  if (format !== 'webm' && format !== 'thumbnail') {
    return response.status(400).send('Invalid generated media format');
  }
  return response.status(404).send(
    format === 'thumbnail' ? 'Generated thumbnail disabled' : 'Generated preview video disabled',
  );
}
