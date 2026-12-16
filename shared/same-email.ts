// emails are stored as they were typed, but compared whatever their case
export const sameEmail = (a: string | undefined, b: string | undefined) =>
  !!a && a.toLowerCase() === b?.toLowerCase()
