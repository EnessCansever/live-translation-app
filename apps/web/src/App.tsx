import { motto } from './locales/en'

export default function App() {
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <title>{motto.closing}</title>
      <h1 className="text-[clamp(1.125rem,6vw,4.5rem)] leading-tight font-medium tracking-tight">
        {motto.opening}
        <span className="block font-editorial text-[1.3em] font-normal text-accent italic">
          {motto.closing}
        </span>
      </h1>
    </main>
  )
}
