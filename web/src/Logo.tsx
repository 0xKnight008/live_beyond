type LogoProps = {
  className?: string
  iconOnly?: boolean
  monochrome?: boolean
  label?: string
}

export default function Logo({ className = '', iconOnly = false, monochrome = false, label = 'LIVE BEYOND' }: LogoProps) {
  const frame = monochrome ? 'currentColor' : '#000000'
  const primary = monochrome ? 'currentColor' : '#0099FF'
  const offset = monochrome ? 'currentColor' : '#FE3B1F'
  const icon = (
    <>
      <path d="M3.5 3.5H70M3.5 3.5V116.5M3.5 116.5H116.5M116.5 116.5V65" fill="none" stroke={frame} strokeWidth="7" />
      <text x="18" y="78" fill={frame} fontSize="56">L</text>
      {!monochrome && <text x="61" y="82" fill={offset} fontSize="56">B</text>}
      <text x="57" y="78" fill={primary} fontSize="56">B</text>
    </>
  )

  if (iconOnly) {
    return <svg className={`logo-svg ${className}`} viewBox="0 0 120 120" role="img" aria-label={label}><g fontFamily="Archivo Black, sans-serif" fontWeight="900">{icon}</g></svg>
  }

  return (
    <svg className={`logo-svg ${className}`} viewBox="0 0 390 135" role="img" aria-label={label}>
      <g fontFamily="Archivo Black, sans-serif" fontWeight="900">
        {icon}
        <text x="145" y="52" fill={frame} fontSize="44">LIVE</text>
        {!monochrome && <text x="149" y="104" fill={offset} fontSize="42">BEYOND</text>}
        <text x="145" y="100" fill={primary} fontSize="42">BEYOND</text>
      </g>
      <text x="147" y="128" fill={frame} fontFamily="Liter, monospace" fontSize="10" letterSpacing="2">LIVEBEYOND.IO</text>
    </svg>
  )
}
