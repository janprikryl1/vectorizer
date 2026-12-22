# Vektorizér

Převod rastrových obrázků (PNG, JPEG, WebP, GIF, BMP) na vektorové SVG.
Funkčně stejná věc jako Vector Magic — vlastní implementace, bez závislostí,
celý výpočet běží v prohlížeči a obrázek se nikam neodesílá.

## Spuštění

```bash
npm start
```

Pak otevři <http://localhost:5177>. Nic se neinstaluje, `server.mjs` je prostý
statický server ze standardní knihovny Node.

## Testy

```bash
npm test
```

Tři sady, všechny bez závislostí:

| soubor | co ověřuje |
| --- | --- |
| `test/trace.test.mjs` | geometrii trasovače — plocha uzavřená obrysy musí přesně odpovídat počtu pixelů regionu, obrysy musí být uzavřené smyčky po mřížce |
| `test/path.test.mjs` | vygenerovaná data cest — každá podcesta se uzavírá ve svém počátku a navazující řetězce na sebe přesně navazují |
| `test/subpixel.test.mjs` | přesnost subpixelového umístění hran — měří odchylku obrysu od kružnice, ze které byl obrázek vykreslen |
| `test/pipeline.test.mjs` | celou pipeline na syntetických obrázcích — paleta, průhlednost, čištění plošek, rychlost |

## Jak to funguje

Pipeline (`src/lib/pipeline.js`) má sedm kroků:

1. **Potlačení šumu** (`segment.js`) — vícestupňový medián 3×3, který na rozdíl
   od rozostření nerozmaže hrany a na rozdíl od prostého mediánu nesmaže tenké
   čáry (text, kresbu). Odstraňuje osamělé šumové pixely a JPEG artefakty.

2. **Paleta** (`quantize.js`) — k-means++ v prostoru CIELAB, takže vzdálenost
   barev odpovídá tomu, co vidí oko. Barvy se hledají **jen v plochých
   místech** obrázku: pixely antialiasovaných hran jsou přechod mezi dvěma
   barvami a kdyby se započítaly, dostaly by vlastní místo v paletě a kolem
   každé hrany by vznikl roztřepený proužek. Co takhle vybraná paleta mine
   (třeba barva čáry široké jeden pixel, která žádný plochý vnitřek nemá),
   doplní opravný průchod: hledá pixely, které nejsou blízko žádné barvě
   palety **ani** úsečce mezi dvěma z nich — to druhé je přesně definice
   antialiasovaného přechodu. Plochá grafika s nejvýše *N* barvami se převezme
   přesně, bez aproximace.

3. **Segmentace** (`segment.js`) — každý pixel dostane nejbližší barvu palety.
   U malé palety (do 16 barev) se vyhlazené okrajové pixely, které leží na
   přechodu mezi dvěma barvami, přiřadí jedné z nich, ne třetí barvě, která je
   náhodou blíž (jinak má černý text světle modrý lem a tenké tahy se trhají).
   Pak 4-souvislé komponenty a vyčištění: plochy menší než zadaná mez se
   vstřebají do souseda, se kterým sdílejí nejdelší hranici.

4. **Trasování obrysů** (`trace.js`) — tohle je jádro. Obrysy se nevedou po
   pixelech, ale po *prasklinách*, tedy po mřížce mezi pixely. Praskliny se
   seskupí do **řetězců** vedoucích od jedné křižovatky (vrchol, kde se stýkají
   tři a více ploch) ke druhé. Obrys plochy je pak seznam řetězců.

   Smysl téhle konstrukce: řetězec se zjednoduší a vyhladí **jen jednou** a obě
   plochy po jeho stranách se odkazují na tentýž výsledek. Sousední tvary tak
   mají doslova stejnou geometrii hranice — žádné bílé spáry, žádné překryvy.
   Běžné vektorizéry trasují každou plochu zvlášť a spáry pak musí zakrývat.

5. **Subpixelové hrany** (`subpixel.js`) — trasování po mřížce umí hranu položit
   jen na celé pixely, takže obrys nese zhruba třetinu pixelu schodišťové
   chyby, kterou už žádné vyhlazení neodstraní. Antialiasovaný originál ale
   ještě ví, kde hrana uvnitř pixelu leží: pixel ze 30 % pokrytý popředím je
   ve 30 % barevného přechodu mezi oběma plochami. Z hodnot ve čtyřech pixelech
   kolem vrcholu se spočítá hodnota toho přechodového pole a jeho gradient a
   vrchol se posune na izolinii poloviční hodnoty. Posun závisí jen na vrcholu
   samotném — nikdy na tom, která plocha nebo který řetězec se ptá — takže
   sdílené hranice i křižovatky zůstanou svařené.

   U měřeného případu klesne průměrná odchylka obrysu od předlohy z 0,38 px na
   0,09 px. Tam, kde žádný přechodový pixel není (pixel art, už posterizovaná
   grafika), se hrany nehýbou vůbec — není co číst.

6. **Zjednodušení a křivky** (`fit.js`) — Ramer-Douglas-Peucker a po něm převod
   na kubické Bézierovy křivky s tečnami z centrálních diferencí. Rohy se
   poznají podle úhlu zatáčky, ale jen když jsou obě ramena dost dlouhá:
   zbytky pixelového schodiště zatáčejí taky o 90° a kdyby se braly jako rohy,
   z kružnice by byla pila. Pravé úhly skutečných tvarů zůstanou ostré při
   jakémkoli nastavení vyhlazení.

7. **SVG** (`svg.js`) — plochy stejné barvy se spojí do jediné cesty s
   `fill-rule="evenodd"`, což správně řeší i tvary vnořené v dírách a výrazně
   sráží velikost souboru. Největší barva se vykreslí jako obdélník na pozadí a
   její cesty se vynechají úplně.

Těžký výpočet běží ve Web Workeru (`src/worker.js`), takže UI zůstává svižné;
při každé změně nastavení se běžící výpočet zruší a spustí nový.

## Ovládání

| co | jak |
| --- | --- |
| načtení | přetažení, tlačítko, nebo <kbd>Ctrl</kbd>+<kbd>V</kbd> ze schránky |
| zobrazení | <kbd>1</kbd> originál, <kbd>2</kbd> vektor, <kbd>3</kbd> porovnání s posuvným dělítkem |
| zoom | kolečko myši, <kbd>+</kbd> / <kbd>−</kbd>, <kbd>0</kbd> vepsat do okna |
| posun | tažení myší |
| export | SVG, kopie kódu do schránky, nebo PNG ve dvojnásobném rozlišení |

Obrázky delší než 2400 px se pro výpočet zmenší, ale SVG se uloží v původní
velikosti (vektor se škáluje bez ztráty).

## Nastavení

- **Počet barev** — strop palety. Plochá grafika si vezme přesné barvy originálu.
- **Detail** — tolerance zjednodušení obrysu, od 0,1 px po 3 px.
- **Vyhlazení** — na nule lomené polygony, na stovce plynulé křivky.
- **Čištění plošek** — pod kolik pixelů se plocha vstřebá do okolí.
- **Potlačení šumu** — počet průchodů mediánu.
- **Zachovat průhlednost** — průhledná místa zůstanou bez výplně.
- **Subpixelové hrany** — odvodí z antialiasingu originálu, kde hrana uvnitř
  pixelu leží. Vypni, chceš-li obrysy přesně po pixelové mřížce.
- **Překrývat hrany** — půlpixelový obrys ve stejné barvě jako výplň. Geometrie
  sousedů sedí přesně, ale prohlížeče vyhlazují každou cestu zvlášť, takže na
  dotyku může prosvítat vlásková čára; tohle ji zakryje.

## Struktura

```
index.html          UI
assets/styles.css   vzhled (světlý i tmavý motiv podle systému)
server.mjs          statický server pro vývoj
src/main.js         vstupní bod UI, propojí moduly z src/ui/
src/ui/             UI po funkcích: input, options, runner, results, viewer,
                    export; sdílené dom.js a state.js
src/worker.js       běh pipeline mimo hlavní vlákno
src/samples.js      ukázkové obrázky
src/lib/            pipeline: color, quantize, segment, trace, subpixel, fit, svg;
                    labels.js se speciálními hodnotami štítků
test/               testy (node, bez závislostí)
```
