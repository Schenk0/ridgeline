export const wholeMetres = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
export const aboveGround = (agl: number) => wholeMetres.format(Math.max(0, agl))

export const signedTenths = new Intl.NumberFormat('en-US', {
  signDisplay: 'exceptZero',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

export const speedKmh = (metresPerSecond: number) => Math.round(metresPerSecond * 3.6)

export const compassLabel = (degrees: number) => ['N', 'E', 'S', 'W'][degrees / 90] ?? String(degrees)
