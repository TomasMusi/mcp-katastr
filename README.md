# cuzk-mcp

MCP server, díky kterému se můžeš Claude ptát na český katastr nemovitostí normální větou:

> Na jaké parcele stojí Václavské náměstí 55 v Praze, jak je velká a kdo jsou sousedi?

Claude si sám zavolá potřebné nástroje a odpoví z živých dat ČÚZK. Server běží u tebe v počítači, jen čte a nic v katastru nemění.

- **Cena:** 0 Kč. Žádnou placenou službu nepoužívá.
- **Registrace:** pro deset nástrojů není potřeba. Dalších pět chce bezplatný klíč k API KN.

## Obsah

1. [Co umí a co ne](#co-umí-a-co-ne)
2. [Instalace](#instalace)
3. [Připojení ke Claude](#připojení-ke-claude)
4. [Klíč k API KN](#klíč-k-api-kn)
5. [Na co se můžeš ptát](#na-co-se-můžeš-ptát)
6. [Přehled nástrojů](#přehled-nástrojů)
7. [Slovníček](#slovníček)
8. [Odkud jsou data](#odkud-jsou-data)
9. [Pravidla používání](#pravidla-používání)
10. [Když něco nefunguje](#když-něco-nefunguje)
11. [Pro vývojáře](#pro-vývojáře)

## Co umí a co ne

| Bez klíče | S klíčem k API KN | Neumí |
|---|---|---|
| najít adresu, i bez diakritiky | číslo LV parcely, stavby i bytu | jména vlastníků |
| najít katastrální území a parcelu | plomby | zástavy, exekuce a věcná břemena |
| výměra, druh pozemku, hranice | seznam bytů v domě | úřední výpis z katastru |
| údaje o budově | stav řízení | cokoli v katastru měnit |
| sousední parcely | způsob ochrany nemovitosti | |
| bonita půdy (BPEJ) a chráněná území přírody | zbývající denní limit | |
| obrázek katastrální mapy | | |

Vlastníky zjistíš sám: server u každé parcely vrací odkaz do Nahlížení do KN, který otevřeš v prohlížeči a přihlásíš se.
Úplný výpis z LV i se zástavami a břemeny prodává ČÚZK v dálkovém přístupu za
[100 Kč](https://cuzk.gov.cz/Katastr-nemovitosti/Poplatky/Uctovani-vystupu-z-KN-poskytovanych-DP-A-WSDP.aspx).

**Stav:** nástroje bez klíče jsou vyzkoušené proti živým službám. Nástroje `kn_*` odpovídají oficiální specifikaci,
se skutečným klíčem ale zatím vyzkoušené nejsou.

## Instalace

Potřebuješ [Node.js](https://nodejs.org) 20 nebo novější (vyzkoušeno na verzi 22 ve Windows 11) a připojení k internetu.

Ve složce projektu spusť:

```powershell
npm install
```

Pak server [připoj ke Claude](#připojení-ke-claude) a zeptej se třeba: „Na jaké parcele stojí Václavské náměstí 55 v Praze?“
Má vyjít parcela 6 v k. ú. Nové Město.

## Připojení ke Claude

Ve všech příkladech nahraď `C:\cesta\k\cuzk-mcp` skutečnou cestou k téhle složce. Když složku později přesuneš,
musíš server připojit znovu.

### Claude Code

```powershell
claude mcp add cuzk --scope user -- node "C:\cesta\k\cuzk-mcp\src\index.js"
```

`--scope user` znamená, že server uvidíš ve všech projektech. Kontrola:

```powershell
claude mcp get cuzk
```

Nástroje se objeví v nové session. Odpojení:

```powershell
claude mcp remove cuzk --scope user
```

### Claude Desktop

Do souboru `%APPDATA%\Claude\claude_desktop_config.json` přidej server `cuzk`. Pokud už v souboru nějaké servery máš,
vlož jen část `"cuzk": { … }` mezi ně. Zpětná lomítka musí být zdvojená:

```json
{
  "mcpServers": {
    "cuzk": {
      "command": "node",
      "args": ["C:\\cesta\\k\\cuzk-mcp\\src\\index.js"]
    }
  }
}
```

Potom aplikaci úplně ukonči a znovu spusť.

## Klíč k API KN

Klíč potřebuješ jen pro nástroje, které začínají `kn_`.

1. Otevři <https://registrace.cuzk.gov.cz>, sekce „API dat katastru nemovitostí“.
2. Přihlas se Identitou občana. Firmy se přihlašují účtem Dálkového přístupu.
3. Vygeneruj si klíč.
4. Předej ho serveru jako proměnnou prostředí `CUZK_API_KEY`.

**Claude Code:** pokud už je server připojený, nejdřív ho odpoj příkazem výše. Pak ho přidej i s klíčem:

```powershell
claude mcp add cuzk --scope user -e CUZK_API_KEY=TVUJ_KLIC -- node "C:\cesta\k\cuzk-mcp\src\index.js"
```

**Claude Desktop:** pod řádek `args` doplň `env` (a za `args` čárku):

```json
"env": { "CUZK_API_KEY": "TVUJ_KLIC" }
```

Dobré vědět:

- Klíč neposílej do chatu a nedávej do gitu. V nastavení Claude je uložený jako čitelný text.
- Server soubor `.env` nečte, klíč musí přijít jako proměnná prostředí.
- Limit je [500 volání denně pro osoby a 1 000 pro firmy](https://www.cuzk.gov.cz/Urady/Cesky-urad-zememericky-a-katastralni/Casto-hledane-informace/Poskytovani-informaci-106-1999-Sb/Zverejneni-obsahu-informaci-poskytnutych-na-za-(1)/2026/Informace-o-dalkovem-pristupu-do-katastru-a-webovy.aspx)
  a nejde navýšit. Počítají se i dotazy, které nic nenajdou.
- Po vyčerpání limitu ČÚZK další volání odmítne. Nic se nedoplácí.
- Klíč časem vyprší. Datum ukáže nástroj `kn_limit`.

## Na co se můžeš ptát

Bez klíče:

- „Najdi Václavské náměstí 55 v Praze a řekni mi, co je to za budovu.“
- „Jak velká je parcela 14/2 v k. ú. Nové Město v Praze a co na ní je?“
- „Ukaž mi katastrální mapu téhle parcely a 100 metrů kolem.“
- „Jaké parcely s ní sousedí?“
- „Zasahuje do toho pozemku chráněná krajinná oblast?“
- „Jaká parcela je na souřadnicích 50.0802, 14.4297?“

S klíčem:

- „Jaké je číslo LV toho domu a je na něm plomba?“
- „Vypiš jednotky v domě na Václavském náměstí 55.“
- „V jakém stavu je řízení V-1234/2026-101?“
- „Kolik volání mi dnes zbývá?“

## Přehled nástrojů

Názvy ani parametry znát nemusíš, Claude je doplní sám. Tady jsou pro kontrolu a pro vlastní skripty.

Nástroje na sebe navazují:

```text
adresa      -> najdi_adresu            -> adresni_misto_kod -> budova_na_adrese, kn_stavba
název k. ú. -> najdi_katastralni_uzemi -> ku_kod            -> najdi_parcelu
souřadnice  -> parcela_v_bode          -> parcela_id
adresa nebo parcela_id -> prehled (vše najednou)
parcela_id  -> detail_parcely, sousedni_parcely, ochrana_uzemi, mapa_parcely, kn_parcela
```

`parcela_id` vrací `najdi_parcelu` a `parcela_v_bode` v poli `id` a `budova_na_adrese` v poli `parcela_id`.

### Bez klíče

#### `prehled`

Všechno o adrese nebo parcele jedním voláním: údaje o parcele, stavby na ní, sousedé, BPEJ, chráněná území a mapa.
Je rychlejší než volat nástroje jednotlivě.

| Parametr | Povinný | Popis |
|---|---|---|
| `adresa` | jeden z dvojice | adresa jako text |
| `parcela_id` | jeden z dvojice | id parcely jako text |
| `okraj_m` | ne | okolí na mapě v metrech 5–500, výchozí 40 |

Když adrese odpovídá víc míst, vrátí v `moznosti` jejich seznam. Co u parcely nejde zjistit, popíše v `nedostupne`.

#### `najdi_adresu`

Hledá adresu, ulici nebo obec. Nevadí chybějící diakritika, malá písmena ani chybějící číslo popisné.

| Parametr | Povinný | Popis |
|---|---|---|
| `dotaz` | ano | text, 2–100 znaků |
| `limit` | ne | počet výsledků 1–20, výchozí 5 |

Dotaz `vaclavske namesti 55 praha` vrátí:

```json
{
  "vysledky": [
    {
      "nazev": "Václavské náměstí 1306/55, Nové Město, 11000 Praha 1",
      "typ": "AdresniMisto",
      "adresni_misto_kod": 21711101,
      "stavba_ruian_kod": 21658200,
      "lon": 14.429679964971012,
      "lat": 50.080234198181216
    }
  ],
  "zdroj": "© ČÚZK, RÚIAN"
}
```

U ulic a obcí jsou oba kódy `null`, protože nejde o konkrétní adresu.

Když se dům s hledaným číslem nenajde, vrátí jiné domy ve stejné ulici označené `jine_cislo: true`.

#### `najdi_katastralni_uzemi`

Najde kód katastrálního území podle začátku názvu. Nevadí chybějící diakritika ani velikost písmen.

| Parametr | Povinný | Popis |
|---|---|---|
| `nazev` | ano | začátek názvu, 2–60 znaků |
| `limit` | ne | 1–50, výchozí 10 |

Vrací `ku_kod`, `nazev`, `obec` a `digitalni_mapa`, přesné shody první. Pole `celkem` říká, kolik území vyhovuje,
i když se jich kvůli `limit` vypíše méně. Stejný název mívá víc území, rozhoduje obec.

#### `najdi_parcelu`

| Parametr | Povinný | Popis |
|---|---|---|
| `ku_kod` | ano | kód katastrálního území |
| `cislo` | ano | `123`, `123/4` nebo `st. 123/4`, funguje i `parc. č. 123/4` |

**Pozor:** „5“ a „st. 5“ jsou dvě různé parcely. Když zadané číslo neexistuje, ale v druhé řadě ano, server ji vrátí
s polem `upozorneni`. Když neexistuje v žádné, vrátí v `podobna_cisla` parcely se stejným základem, třeba k „14“ nabídne „14/1“.

#### `parcela_v_bode`

| Parametr | Povinný | Popis |
|---|---|---|
| `lon` | ano | zeměpisná délka, 12–19 |
| `lat` | ano | zeměpisná šířka, 48,5–51,1 |

V územích bez úplné digitální mapy může být seznam prázdný, i když tam parcela je. Hledej ji podle čísla.

Mapové aplikace obvykle ukazují nejdřív šířku. Prohozené souřadnice server odmítne.

#### `detail_parcely`

| Parametr | Povinný | Popis |
|---|---|---|
| `parcela_id` | ano | id parcely jako text |
| `hranice` | ne | `true` přidá lomové body `[lon, lat]`, výchozí `false` |

Vrací číslo, výměru, druh pozemku, název k. ú., stavby na parcele a odkaz do Nahlížení. Číslo LV zde není.

#### `sousedni_parcely`

Parametr `parcela_id`. Vrací všechny parcely, které se dané parcely dotýkají, i kdyby jen rohem.
U každé je id, číslo, výměra a druh pozemku. Kód k. ú. je jen u sousedů z jiného území, víc zjistí `detail_parcely`.
Vypíše nejvýš 200 sousedů, a když jich je víc, řekne kolik.

#### `budova_na_adrese`

Parametr `adresni_misto_kod`. Vrací id parcely, číslo popisné, počet podlaží a bytů, plochy, obestavěný prostor
a datum dokončení. Co v registru chybí, je `null`.

#### `ochrana_uzemi`

Parametr `parcela_id`. Vrací kódy BPEJ a názvy těchto území: národní park, CHKO, národní přírodní rezervace a památka,
přírodní rezervace a památka, evropsky významná lokalita, ptačí oblast.

Zahrnuje i území, která se parcely jen dotýkají hranicí. Památkovou ochranu ani věcná břemena neukazuje.

#### `mapa_parcely`

| Parametr | Povinný | Popis |
|---|---|---|
| `parcela_id` | ano | id parcely jako text |
| `okraj_m` | ne | okolí v metrech 5–500, výchozí 40 |

Vrací obrázek PNG 800 × 800 bodů s parcelou uprostřed. Mapa ukáže nejvýš 1 100 × 1 100 m, protože větší plochu
ČÚZK nevykreslí. Z větší parcely je proto vidět jen část kolem její hranice a server na to upozorní.

U parcely bez hranic skončí chybou, stejně jako
`sousedni_parcely` a `ochrana_uzemi`. Týká se to území bez úplné digitální mapy.

### S klíčem

Každé volání ubírá z denního limitu. Stejný dotaz do hodiny znovu neubírá, dokud server běží. Výjimkou je `kn_limit`,
který se ptá vždy. Odpovědi mají podobu podle [specifikace ČÚZK](https://api-kn.cuzk.gov.cz/swagger): `data`, `zpravy`,
`aktualnostDatK` (k jakému datu údaje platí) a `provedenoVolani`.

| Nástroj | Parametry | Co vrací |
|---|---|---|
| `kn_parcela` | `parcela_id` | číslo LV, výměra, ochrana, BPEJ, plomby |
| `kn_stavba` | `adresni_misto_kod` | číslo LV, jednotky, parcely, ochrana, plomby |
| `kn_jednotka` | `jednotka_id` (z pole `jednotky` v `kn_stavba`) | číslo LV, podíl na společných částech, plomby |
| `kn_rizeni` | `typ`, `cislo`, `rok`, `pracoviste` | stav řízení, provedené operace |
| `kn_limit` | žádné | použitá volání, limit, platnost klíče |

Spisovou značku `V-1234/2026-101` rozepíšeš jako `typ` V, `cislo` 1234, `rok` 2026, `pracoviste` 101.
Povolené typy jsou `V` (vklad), `Z` (záznam), `PGP` (potvrzení geometrického plánu), `PD` a `ZPV`.

## Slovníček

| Pojem | Význam |
|---|---|
| **ČÚZK** | Český úřad zeměměřický a katastrální, provozovatel všech použitých služeb |
| **RÚIAN** | veřejný registr územní identifikace, adres a nemovitostí |
| **KN** | katastr nemovitostí |
| **k. ú.** | katastrální území. Čísla parcel i LV platí jen uvnitř něj, proto je vždy uváděj spolu s ním. |
| **LV** | list vlastnictví, pod jeho číslem najdeš vlastníky a práva k nemovitosti |
| **Plomba** | značka, že na nemovitosti právě probíhá řízení, třeba převod |
| **Jednotka** | samostatně zapsaný byt nebo nebytový prostor |
| **BPEJ** | bonitovaná půdně ekologická jednotka, pětimístný kód kvality zemědělské půdy |
| **S-JTSK** | český souřadnicový systém (EPSG:5514), mapa ho uvádí u výřezu |
| **WGS84** | souřadnice, jaké používá GPS |

## Odkud jsou data

| Služba | Adresa | K čemu |
|---|---|---|
| RÚIAN | `ags.cuzk.gov.cz` | adresy, parcely, budovy, chráněná území |
| Mapová služba WMS | `services.cuzk.gov.cz` | obrázek mapy |
| REST API KN | `api-kn.cuzk.gov.cz` | nástroje `kn_*` |

Jinam server nic neposílá. Tvoje dotazy a odpovědi ale vidí Claude, protože s nimi pracuje.

## Pravidla používání

- Údaje jsou **informativní**. Pro smlouvy, úřady a banku potřebuješ výpis z katastru.
- Na API KN se vztahují [podmínky ČÚZK](https://api-kn.cuzk.gov.cz/PodminkyUzivani). Klíč nesmíš předat jiné osobě ani
  službě a data smíš použít jen k účelům podle katastrálního zákona. Proto nespouštěj server s vlastním klíčem pro ostatní.
- **Nahlížení do KN nečti strojově.** Server jen vrací odkaz, otevírá ho člověk.
- Při zveřejnění údajů uveď zdroj ČÚZK.
- Neposílej hromadně velké množství dotazů. Veřejné služby limit neuvádějí, ale používají je i ostatní.

## Když něco nefunguje

| Co vidíš | Co s tím |
|---|---|
| Claude nástroje nevidí | Otevři novou session, u Claude Desktop ukonči a spusť celou aplikaci. Zkontroluj, že cesta k `index.js` je úplná a správná. |
| `Chybí CUZK_API_KEY` | Nástroj potřebuje [klíč](#klíč-k-api-kn). Ostatní nástroje fungují i bez něj. |
| `API KN odmítlo klíč` | Klíč je špatně opsaný nebo vypršel. Vygeneruj nový. |
| `Denní limit API KN je vyčerpaný` | Počkej na nové období. Nástroje bez `kn_` fungují dál. |
| `CUZK_API_KEY obsahuje nepovolené znaky` | Klíč je špatně zkopírovaný, vlož ho znovu celý. |
| `… vrátilo nečitelnou odpověď` | ČÚZK má nejspíš odstávku, zkus to později. |
| `Server … neodpovídá` | Výpadek ČÚZK nebo internetu, zkus to později. U veřejných služeb to server sám zkouší dvakrát. |
| `Číslu parcely … nerozumím` | Použij tvar `123`, `123/4` nebo `st. 123/4`. |
| `Parcela nemá v RÚIAN hranice` | Území nemá úplnou digitální mapu. `najdi_parcelu` a `detail_parcely` fungují i tam. |
| Katastrální území se nenašlo | Zkontroluj překlepy a zadej začátek názvu, ne jeho prostřední část. |
| Našla se adresa v jiném městě | Přidej do dotazu obec nebo PSČ. |

Když server spustíš ručně přes `node src/index.js`, nic nevypíše a čeká. To je v pořádku, mluví jen s klientem MCP.
Ukončíš ho Ctrl+C.

## Pro vývojáře

Čistý JavaScript bez sestavování. Závislosti jsou `@modelcontextprotocol/server` a `zod`.

```text
src/index.js     spuštění přes stdio
src/server.js    definice nástrojů a pokyny pro Claude
src/ruian.js     dotazy do RÚIAN a mapa
src/apikn.js     klient REST API KN
src/http.js      časový limit, opakování, chyby
src/cache.js     omezená paměť na výsledky
```

### Na co myslet při úpravách

- **Standardní výstup patří protokolu.** Ladicí výpisy piš přes `console.error`, `console.log` rozbije spojení.
- **Adresy hledej podle polohy.** Vrstva adres nemá index na text ani na `kod`, takový dotaz trvá kolem 0,5–0,8 s.
  Podle polohy je to asi 0,1 s. Proto je `budova_na_adrese` bez předchozího `najdi_adresu` pomalejší.
- **Parcely jsou ve dvou vrstvách.** Vrstva 0 (definiční body) má i parcely bez hranic, vrstva 5 (polygony) jen ty s hranicemi.
- **ArcGIS hlásí chyby se stavem 200.** Kontroluje se pole `error` v těle odpovědi.
- **Druh číslování parcel:** 1 je stavební („st.“), 2 pozemková.
- **API KN se po chybě nevolá znovu**, i neúspěšné volání se počítá do limitu.
- **Paměť:** nejvýš 1 000 odpovědí z RÚIAN a 30 map (10 minut) a 500 odpovědí z API KN (1 hodina). Po vypnutí serveru se smaže.
- **Text pro uživatele** patří do `ToolError`. Ostatní chyby se navíc zapisují do chybového výstupu.

### Orientační rychlost

Medián z pěti měření na jednom počítači. Většinu času tvoří čekání na ČÚZK.

| Operace | Čas |
|---|---|
| parcela podle čísla nebo souřadnic | 0,1 s |
| detail, sousedé, ochrana území | 0,2 s |
| mapa | 0,3 s |
| hledání adresy | 0,4 s |
| adresa a hned její budova | 0,5 s |
| `prehled` podle adresy | 0,8 s |
| stejný dotaz znovu do 10 minut | téměř hned |
