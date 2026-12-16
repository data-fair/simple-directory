export const identityWebhookUrl = (base: string | undefined, type: string, id: string) =>
  `${base}/${type}/${encodeURIComponent(id)}`
