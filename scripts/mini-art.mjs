import {readFileSync,writeFileSync} from 'node:fs'

// WXSS backgrounds cannot use relative image paths. Keep the illustration
// sources here so importing the project doesn't require an asset server.
const art = {
  landscape:readFileSync(new URL('../public/mountains.svg',import.meta.url),'utf8'),
  ridge:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 360">
  <defs><linearGradient id="shade"><stop stop-color="#105747"/><stop offset=".7" stop-color="#105747" stop-opacity="0"/></linearGradient>
  <linearGradient id="air" x2="0" y2="1"><stop stop-color="#105747"/><stop offset="1" stop-color="#568e76"/></linearGradient></defs>
  <path fill="url(#air)" d="M0 0h400v360H0z"/>
  <circle fill="#ffb976" cx="294" cy="94" r="44"/>
  <path fill="#fef2c9" d="M202 104l40-5 32 2 73-5 26 2-56 3 9 3-66 1z"/>
  <path fill="none" stroke="#c1e5c9" stroke-width="2.5" stroke-linecap="round" d="M145 74q12 0 17 7 5-11 15-13m6 23q9 2 10 6 5-8 11-9m-26-37q7 0 9 5 3-6 10-7"/>
  <path fill="#84b99c" d="M0 280L133 165 173 183 223 128 247 149 264 146 317 185 400 126V360H0Z"/>
  <path fill="#b3cfab" d="M132 217L223 128 207 166 218 165 191 191ZM215 224L264 146 254 175 261 171 251 203Z"/>
  <path fill="#518f79" d="M30 276L141 183 228 240 321 164 328 169 400 102V360H30Z"/>
  <path fill="#9bbfa3" d="M40 236H390L311 330H190Z"/>
  <path fill="#2f7764" d="M400 125L328 203 298 209 218 247 323 250 268 274 318 312 400 322Z"/>
  <path fill="#226554" d="M0 155L202 234 131 242 235 268 150 299 0 253Z"/>
  <path fill="#185240" d="M400 210L333 250 265 304 400 332Z"/>
  <path fill="#093d36" d="M0 235L139 279 187 305 244 316 400 276V360H0Z"/>
  <g fill="#0c4539"><path id="p" d="M342 203l-9 29 5-1-11 23 7-2-15 26h46l-13-25 5 2-10-24 4 2Z"/>
  <path d="M378 160l-11 36 6-1-15 33 9-4-20 37h62l-17-36 7 4-15-35 6 2Z M314 238l-16 45 4-1-7 15h38l-10-17 6 1Z"/></g>
  <path fill="url(#shade)" d="M0 0h400v360H0z"/></svg>`
}
const tones=[
  ['#e4f1d5','#ff9252','#96bca2','#489581','#22584f'],
  ['#f7e4bf','#e7783a','#e4bb84','#d48a51','#8e542e'],
  ['#dee9f7','#ffb178','#abbfd7','#688eb2','#314e75']
]
tones.forEach(([sky,sun,back,mid,front],i)=>{
  art['art'+i]=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 148 148">
    <path fill="${sky}" d="M0 0h148v148H0z"/>
    <circle fill="${sun}" cx="${[97,45,87][i]}" cy="${[45,43,42][i]}" r="20"/>
    <path fill="#fff" opacity=".7" d="M13 42l33-3 33 2 50-1-35 3-56 1Z"/>
    ${[
    `<path fill="${back}" d="M0 75L27 58 47 67 65 42 108 84 148 55V148H0Z"/><path fill="${mid}" d="M0 111L52 67 97 98 148 76V148H0Z"/><path fill="${front}" d="M0 76L40 93 69 113 111 117 148 104V148H0Z M25 65l-14 31h28zM45 85l-12 22h24Z"/>`,
    `<path fill="${back}" d="M0 72Q59 85 88 55T148 43V148H0Z"/><path fill="${mid}" d="M0 78Q43 62 111 100L148 123V148H0Z"/><path fill="${front}" d="M0 132Q57 82 148 88V148H0Z"/><path fill="#ffcf8f" d="M38 148Q59 120 98 117T99 91Q142 110 103 122T72 148Z"/>`,
    `<path fill="${back}" d="M0 84L61 41 88 70 148 51V148H0Z"/><path fill="${mid}" d="M0 52L44 80 118 85 148 64V148H0Z"/><path fill="#d5e6e4" d="M0 90H148V148H0Z"/><path fill="${front}" d="M0 87L62 105 38 109 90 123 148 116V148H0Z"/><path fill="#fff" d="M97 73v31H79Z M100 81v23h13Z"/><path fill="${front}" d="M76 106h40l-9 5H85Z"/>`
    ][i]}</svg>`
})
const css=Object.entries(art).map(([name,svg])=>'.'+name+'{background-size:cover;background-position:center;background-repeat:no-repeat;background-image:url("data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64')+'")}').join('\n')
writeFileSync(new URL('../wechat/miniprogram/art.wxss',import.meta.url),css+'\n')
