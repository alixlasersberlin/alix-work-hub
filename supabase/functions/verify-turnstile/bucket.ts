// Das Zählfach der Anmeldeprüfung gehört zur Kombination aus Absenderadresse und
// E-Mail. Ein Fach nur je E-Mail ließe Fremde die Prüfung einer anderen Person
// blockieren, indem sie deren Adresse wiederholt einsenden.
export function loginBucket(email: string, ip: string): string {
  if (ip && email) return `login:${ip}:${email}`;
  return `login:${ip || email || 'anon'}`;
}
