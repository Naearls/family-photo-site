// Stand-in for the Workers-only 'cloudflare:email' module in tests.
export class EmailMessage {
  constructor(from, to, raw) { Object.assign(this, { from, to, raw }); }
}
