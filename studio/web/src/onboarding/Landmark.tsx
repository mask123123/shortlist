import { Globe2 } from 'lucide-react'

function HongKong() {
  return (
    <>
      <path fill="#93bad5" d="M11 54V34h7v-7h6v6h5V21h7v12h24v-6h7v6h5V20h9v13h4v-6h5v27z" />
      <path fill="#4593be" d="M45 53V15l5-11h4l4 11v38zm18 0V23l9 7v23zM19 53V37l6-8 6 8v16z" />
      <path
        fill="none"
        stroke="#d4f4ff"
        strokeWidth="1.4"
        d="M48 52V15l4-10 3 10v37m10-22 6 6-6 6 6 6M33 28v23"
      />
      <path fill="#f07140" d="M37 32 25 48h12zM40 30v18h8z" />
      <path d="M18 50h36l-7 5H28z" fill="#8a523b" />
      <path d="M38 28v23" stroke="#70503f" />
    </>
  )
}
function Singapore() {
  return (
    <>
      <path
        d="M27 53Q37 34 25 21h11l2 32zm21 0q6-22-3-33h11l3 33zm20 0q5-20-4-33h12l4 33z"
        fill="#72b7d4"
      />
      <path
        d="M24 51q13-16 1-31m18 31q13-16 1-31m19 31q13-16 1-31"
        fill="none"
        stroke="#ffd37e"
        strokeWidth="3"
      />
      <path d="M13 15q30 2 74-3l-6 7-58 3q-9-1-10-7" fill="#8d714a" />
      <path d="M16 14q35 2 69-3" stroke="#91b857" strokeWidth="3" />
      <path d="M9 38q9 4 13 6L20 31q6 4 9 13l7-9-3 12q-17 13-24-9" fill="#fffef7" stroke="#82adc0" />
      <path d="M53 54h39l-4-4H54z" fill="#7f9358" />
    </>
  )
}
function London() {
  return (
    <>
      <path fill="#e3ab59" d="M11 53V29l4-8 4 8v9h39V28l4-6 4 6v25zM68 53V18h13v35z" />
      <path
        stroke="#9e6936"
        fill="none"
        strokeWidth="2"
        d="M15 21v-6m47 18V19m5 0h15M12 43h52m6-10h10M74 7V1"
      />
      <path d="m68 18 6-14 7 14zM23 38l4-8 4 8 4-8 4 8 4-8 4 8 4-8 4 8" fill="#618b94" />
      <circle cx="74.5" cy="25" r="5" fill="#ffffe9" stroke="#987141" />
      <path d="M74.5 21v4h3" fill="none" stroke="#8d5524" />
      {Array.from({ length: 9 }, (_, i) => (
        <path key={i} d={'M' + (19 + i * 5) + ' 46v6'} stroke="#825d34" strokeWidth="2" />
      ))}
      <path d="M83 52q2-11 10-2" stroke="#88ab6d" fill="none" strokeWidth="4" />
    </>
  )
}
function NewYork() {
  return (
    <>
      <path fill="#91b6d1" d="M44 53V40h7v-9h5v8h5V23h7v12h8v-7h5v10h6v15z" />
      <path stroke="#6c9ab1" d="M64 24V15m3 12v22m-4-22v22M52 34v15" />
      <path d="M17 53v-5h4V38h19v10h5v5z" fill="#d0ab70" />
      <path d="M20 39l6-16-6-13 4-2 7 11 5 2 4 6-6 1 5 11z" fill="#4fae9d" />
      <path d="M32 39l-3-12 6-5m-9 16 3-11" stroke="#3a877d" fill="none" strokeWidth="2" />
      <circle cx="32" cy="16" r="4" fill="#4fae9d" />
      <path d="m28 15-3-4 4 1 1-5 2 5 4-5v6l5-1-5 4" fill="#40897c" />
      <path d="M19 8q-2-4 2-7l3 6-4 4z" fill="#e9a232" />
    </>
  )
}
function Sydney() {
  return (
    <>
      <path d="M6 50h85l-9 4H9zM12 45h68v5H12z" fill="#d99a50" />
      <path
        d="M15 44 8 28q16 2 24 16L19 19q22 6 31 25L32 9q22 6 31 35l8-17 16 1-12 16z"
        fill="#fffdf1"
        stroke="#8395a1"
        strokeWidth="1.3"
      />
      <path d="M12 44q8-12 21 0m0 0q7-12 17 0m2 0q7-12 16 0" fill="#7297ac" />
      <path d="M37 15q22 11 24 27M63 43q3-12 17-14" fill="none" stroke="#ecd9b2" strokeWidth="2" />
    </>
  )
}
export default function Landmark({ country }: { country: string }) {
  const City = (
    { 'Hong Kong': HongKong, Singapore, UK: London, USA: NewYork, Australia: Sydney } as Record<
      string,
      () => React.ReactNode
    >
  )[country]
  if (!City) return <Globe2 size={42} strokeWidth={1.2} color="var(--ob-blue)" aria-hidden />
  return (
    <svg viewBox="0 0 100 62" fill="none" aria-hidden>
      <path
        d="M4 43Q1 27 20 25 17 12 35 13 48 1 62 14 82 9 85 25 102 29 94 42L74 52H20z"
        fill="#9edbf7"
        opacity=".32"
      />
      <path
        d="M14 51h77M6 54h77m-60 3h66m-54 3h28"
        strokeLinecap="round"
        stroke="#71c7e5"
        strokeWidth="2.2"
        opacity=".8"
      />
      <City />
    </svg>
  )
}
