# Elkoll

Håll koll på elförbrukning och elkostnad månad för månad.

- **Analys:** kostnad per kostnadsslag, förbrukning mot föregående år, öre/kWh och bilens laddning.
- **Fast vs rörligt:** vad ett fast pris hade kostat jämfört med kvartspris, månad för månad.
- **Data:** importera PDF-fakturor, lägg in, redigera och ta bort månader. Import och export som CSV.

## Installera

Du behöver bara Docker och filen [`docker-compose.yml`](docker-compose.yml):

```sh
curl -O https://raw.githubusercontent.com/greycreations/elkoll/main/docker-compose.yml
docker compose up -d
```

I Windows PowerShell skriver du `curl.exe` i stället för `curl`.

Öppna sedan <http://localhost:8080>.

Kommandot fungerar när repot och paketet på GitHub Container Registry är publika.
Är de privata behöver du hämta filen manuellt och först köra `docker login ghcr.io`.

**Uppdatera:** `docker compose pull && docker compose up -d`

**Säkerhet:** appen har ingen inloggning. Alla i ditt nätverk kan läsa och ändra data.
Exponera den inte mot internet. Vill du bara nå den från datorn den körs på, ändra porten till `"127.0.0.1:8080:8080"`.

## Data och säkerhetskopia

Databasen (SQLite) ligger i Docker-volymen `elkoll-data` och finns kvar när du uppdaterar.
`docker compose down -v` raderar den. Säkerhetskopiera med **Exportera CSV** under Data.
Exporten innehåller alla månader men inte de jämförelsepriser du ställt in.

## Så fyller du i en månad

Månaden är den då elen förbrukades. Skriv av siffrorna som de står på fakturorna:

- **Tibber** (belopp exkl. moms): kWh, spotpris, Grid Rewards, fasta påslag och rörliga kostnader i kronor,
  månadsavgift och fakturans summa. Appen lägger på 25 % moms.
- **Härryda Energi** (belopp inkl. moms): säkring, fast avgift per år, elöverföring och energiskatt i öre/kWh,
  mätaravläsning vid start och slut samt fakturans summa.

En månad kan sparas med bara den ena fakturan och kompletteras senare. Fakturans summa gäller i analysen när den
är ifylld, annars räknas den ut från posterna.

## Importera PDF-fakturor

Under **Data** kan du dra in fakturorna från Tibber och Härryda Energi. Appen läser värdena, väljer månad efter
förbrukningsperioden på fakturan (inte fakturadatumet) och visar allt för kontroll innan något sparas. Har du släppt fakturor för flera månader kan du spara dem med **Spara alla**; månader där ett sparat värde skulle ändras sparas var för sig. Bilens värden fylls i för hand.

PDF:en läses i webbläsaren och skickas aldrig till servern. Bara formulärets fält plockas ut.
Importen bygger på fakturornas nuvarande utformning för kvartsprisavtal. Ändras den kan vissa fält bli tomma.
Inskannade eller fotograferade fakturor går inte att läsa.

## CSV-format

Semikolonseparerad UTF-8, se [`exempel.csv`](exempel.csv). `år` och `månad` krävs, och minst en av fakturorna.
`avtal` är `kvart` eller `fast`; för `fast` krävs `kvartspris_öre`. Tomt `bil_kr` räknas ut från månadens snittpris.

Kommer du från första versionen sparas den gamla tabellen undan som `months_v1` i databasen och visas inte längre.
CSV-filer från den versionen går inte att importera.

## Utveckling

Kräver Node 24 eller senare.

```sh
npm install
npm run dev       # API på port 8080
npm run dev:web   # gränssnittet med automatisk omladdning, i en andra terminal
npm test
npm run build
```
