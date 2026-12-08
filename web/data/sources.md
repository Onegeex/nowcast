# Nowcast data sources

Generated 2026-12-08T00:35:12+01:00 (Africa/Lagos, WAT).

| Source | URL | HTTP status / bytes | Fetched at (WAT) | Used for |
|---|---|---|---|---|
| imf_cpi_monthly | https://api.imf.org/external/sdmx/2.1/data/IMF.STA,CPI/*.CPI._T.*.M?startPeriod=2025-01 | 200 / 61404967 | 2026-12-08T00:34:57 | Latest monthly CPI YoY (all-items) and index; 3-month trend |
| imf_cpi_quarterly | https://api.imf.org/external/sdmx/2.1/data/IMF.STA,CPI/*.CPI._T.YOY_PCH_PA_PT.Q?startPeriod=2025-Q1 | 200 / 3484444 | 2026-12-08T00:34:59 | Quarterly CPI YoY fallback (e.g. New Zealand, Australia-type quarterly reporters) |
| imf_cpi_annual | https://api.imf.org/external/sdmx/2.1/data/IMF.STA,CPI/*.CPI._T.YOY_PCH_PA_PT.A?startPeriod=2023 | 200 / 1611922 | 2026-12-08T00:35:01 | Annual CPI YoY fallback |
| imf_cpi_components | https://api.imf.org/external/sdmx/2.1/data/IMF.STA,CPI/*.CPI.CP01+CP04.YOY_PCH_PA_PT.M?startPeriod=2025-01 | 200 / 10327277 | 2026-12-08T00:35:03 | Food (CP01) and housing/utilities (CP04) YoY components |
| imf_hicp_euroarea | https://api.imf.org/external/sdmx/2.1/data/IMF.STA,CPI/G163.HICP._T.YOY_PCH_PA_PT.M?startPeriod=2026-01 | 200 / 29958 | 2026-12-08T00:35:05 | Euro-area HICP cross-check |
| imf_datamapper_pcpipch | https://www.imf.org/external/datamapper/api/v1/PCPIPCH | 200 / 121340 | 2026-12-08T00:35:07 | IMF WEO annual-average inflation incl. 2026 projection |
| imf_datamapper_countries | https://www.imf.org/external/datamapper/api/v1/countries | 200 / 7095 | 2026-12-08T00:35:09 | IMF country names |
| worldbank_cpi_annual | https://api.worldbank.org/v2/country/all/indicator/FP.CPI.TOTL.ZG?format=json&per_page=20000&date=2020:2026 | 200 / 368482 | 2026-12-08T00:35:09 | World Bank annual inflation fallback |
| worldbank_countries | https://api.worldbank.org/v2/country?format=json&per_page=400 | 200 / 113954 | 2026-12-08T00:35:09 | Country universe (non-aggregate economies) |
| frankfurter_fx_latest | https://api.frankfurter.dev/v2/rates?base=USD | 200 / 12645 | 2026-12-08T00:35:09 | USD FX rates (latest) |
| erapi_fx_latest | https://open.er-api.com/v6/latest/USD | 200 / 2962 | 2026-12-08T00:35:10 | Second FX source for cross-checking |
| eurostat_hicp_ea | https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr?format=JSON&unit=RCH_A&coicop18=TOTAL&geo=EA&sinceTimePeriod=2026-06 | 200 / 4811 | 2026-12-08T00:35:10 | Euro-area HICP incl. Nov 2026 flash |
| petrolcast_fuel | https://huggingface.co/datasets/PetrolCast/fuel-prices/resolve/main/data/fuel_prices.csv | 200 / 10193834 | 2026-12-08T00:35:10 | Gasoline pump prices (CC BY 4.0 compilation of official publishers) |
| country_currency_map | https://raw.githubusercontent.com/mledoze/countries/master/countries.json | 200 / 1398218 | 2026-12-08T00:35:11 | Country -> currency codes (mledoze/countries) |
| frankfurter_fx_2025-12-08 | https://api.frankfurter.dev/v2/rates?base=USD&date=2025-12-08 | 200 / 12715 | 2026-12-08T00:35:11 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-02-11 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-02-11 | 200 / 12640 | 2026-12-08T00:35:11 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-05-12 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-05-12 | 200 / 12650 | 2026-12-08T00:35:11 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-08-10 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-08-10 | 200 / 12643 | 2026-12-08T00:35:11 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-10-24 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-10-24 | 200 / 12649 | 2026-12-08T00:35:11 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-07-01 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-07-01 | 200 / 12650 | 2026-12-08T00:35:12 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-11-09 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-11-09 | 200 / 12641 | 2026-12-08T00:35:12 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-09-30 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-09-30 | 200 / 12650 | 2026-12-08T00:35:12 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-11-18 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-11-18 | 200 / 12635 | 2026-12-08T00:35:12 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-11-12 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-11-12 | 200 / 12640 | 2026-12-08T00:35:12 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-09-01 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-09-01 | 200 / 12644 | 2026-12-08T00:35:12 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-11-06 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-11-06 | 200 / 12640 | 2026-12-08T00:35:12 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-08-01 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-08-01 | 200 / 12646 | 2026-12-08T00:35:12 | USD FX historical (1y change, redenomination checks, fuel conversion) |
| frankfurter_fx_2026-11-16 | https://api.frankfurter.dev/v2/rates?base=USD&date=2026-11-16 | 200 / 12636 | 2026-12-08T00:35:12 | USD FX historical (1y change, redenomination checks, fuel conversion) |

## Curated release calendar and national prints

Each curated entry below is transcribed from the cited page; `verification` says whether the statistics office's own page/PDF was read ('official'), whether it comes from livinginflation.org citing the office ('calendar aggregator'), or from news/secondary calendars ('secondary', treat as expected).

| Country | Release date | Reference period | Publisher | Source | Verification |
|---|---|---|---|---|---|
| NLD | 2026-12-08 | Nov 2026 | Statistics Netherlands (CBS) | https://www.livinginflation.org/calendar/ | calendar aggregator citing CBS |
| CRI | 2026-12-08 | Nov 2026 | INEC Costa Rica | https://www.livinginflation.org/calendar/ | calendar aggregator citing INEC |
| TZA | 2026-12-08 | Nov 2026 | NBS Tanzania | https://www.livinginflation.org/calendar/ | calendar aggregator citing NBS Tanzania |
| CHN | 2026-12-09 | Nov 2026 | National Bureau of Statistics of China | https://www.stats.gov.cn/english/PressRelease/ReleaseCalendar/202512/t20251226_1962154.html | official NBS 2026 release calendar (Dec column: 9/Wed 09:30) |
| MEX | 2026-12-09 | Nov 2026 (monthly INPC) | INEGI | https://inegi.org.mx/contenidos/saladeprensa/doc/cal_2026.pdf | official INEGI 2026 dissemination calendar (09/diciembre, Noviembre) |
| RUS | 2026-12-09 | Nov 2026 | Rosstat | https://forecasteconomy.com/russia/calendar/2026/12 | secondary calendar, marked 'expected' |
| USA | 2026-12-10 | Nov 2026 | U.S. Bureau of Labor Statistics | https://www.bls.gov/schedule/news_release/cpi.htm | official BLS CPI schedule (via search index; bls.gov blocks direct fetch from this box) |
| EGY | 2026-12-10 | Nov 2026 | CAPMAS | https://www.livinginflation.org/calendar/ | calendar aggregator citing CAPMAS |
| IRL | 2026-12-10 | Nov 2026 | CSO Ireland | https://www.livinginflation.org/calendar/ | calendar aggregator citing CSO |
| DNK | 2026-12-10 | Nov 2026 | Statistics Denmark | https://www.livinginflation.org/calendar/ | calendar aggregator citing Statistics Denmark |
| MDA | 2026-12-10 | Nov 2026 | NBS Moldova | https://www.livinginflation.org/calendar/ | calendar aggregator citing NBS Moldova |
| BRA | 2026-12-11 | Nov 2026 (IPCA) | IBGE | https://www.ibge.gov.br/np_download/novoportal/documentos_institucionais/agendaibge/2026/agenda_2026-12-07.pdf | official IBGE weekly agenda 7-13 Dec 2026 (sexta-feira 11 dez, IPCA ref. 11/2026) |
| FRA | 2026-12-11 | Nov 2026 (final) | INSEE | https://www.insee.fr/fr/information/5235017 | official INSEE publication calendar; provisional Nov already published 27 Nov (2.9%) |
| SWE | 2026-12-11 | Nov 2026 | Statistics Sweden (SCB) | https://www.livinginflation.org/calendar/ | calendar aggregator citing SCB |
| IND | 2026-12-12 | Nov 2026 | MoSPI | https://www.mospi.gov.in/uploads/documents/releaseCalender/1791356248513-ARC_2026_27_Sept_2026.pdf | official MoSPI advance release calendar 2026-27 (12th Dec); 12 Dec 2026 is a Saturday, so the date may move |
| CAN | 2026-12-14 | Nov 2026 | Statistics Canada | https://www150.statcan.gc.ca/n1/dai-quo/cal2-eng.htm | official StatCan release schedule (December 14, CPI November 2026) |
| ECU | 2026-12-14 | Nov 2026 | INEC Ecuador | https://www.livinginflation.org/calendar/ | calendar aggregator citing INEC |
| FIN | 2026-12-14 | Nov 2026 | Statistics Finland | https://www.livinginflation.org/calendar/ | calendar aggregator citing Statistics Finland |
| ARG | 2026-12-15 | Nov 2026 (IPC) | INDEC | https://www.indec.gob.ar/Calendario/FiltrosCalendario/mes/Diciembre-2026/0 | official INDEC calendar December 2026 (15 MARTES, IPC Nov 2026) |
| ZAF | 2026-12-15 | Nov 2026 | Statistics South Africa | https://www.statssa.gov.za/publications/P0141/P0141October2026.pdf | official Stats SA P0141 October 2026 release: forthcoming issue November 2026, 15 December 2026 |
| NGA | 2026-12-15 | Nov 2026 | National Bureau of Statistics (Nigeria) | https://naijaticker.com/economic-market-calendar/economic?month=2026-12 | secondary calendar; NBS publishes no advance release calendar, treat as expected |
| ESP | 2026-12-15 | Nov 2026 (final) | INE Spain | https://www.livinginflation.org/calendar/ | calendar aggregator citing INE |
| PAN | 2026-12-15 | Nov 2026 | INEC Panama | https://www.livinginflation.org/calendar/ | calendar aggregator citing INEC |
| JAM | 2026-12-15 | Nov 2026 | STATIN Jamaica | https://www.livinginflation.org/calendar/ | calendar aggregator citing STATIN |
| GBR | 2026-12-16 | Nov 2026 | Office for National Statistics | https://www.ons.gov.uk/releases/consumerpriceinflationuknovember2026 | official ONS release page (16 December 2026 7:00am) |
| ITA | 2026-12-16 | Nov 2026 | Istat | https://www.livinginflation.org/calendar/ | calendar aggregator citing Istat |
| EMU | 2026-12-17 | Nov 2026 (full HICP; flash 3.7% released 1 Dec 2026) | Eurostat / ECB | https://www.ecb.europa.eu/press/calendars/statscal/ges/html/sthicp.en.html | official ECB release calendar (17/12/2026 euro area HICP, reference Nov-2026) via search index |
| AUT | 2026-12-17 | Nov 2026 | Statistics Austria | https://www.livinginflation.org/calendar/ | calendar aggregator citing Statistics Austria |
| JPN | 2026-12-18 | Nov 2026 (national) | Statistics Bureau of Japan | https://www.stat.go.jp/english/data/cpi/1582.html | official Statistics Bureau schedule of release (November -> December 18) |
| SUR | 2026-12-22 | Nov 2026 | ABS Suriname | https://www.livinginflation.org/calendar/ | calendar aggregator citing ABS Suriname |
| SGP | 2026-12-23 | Nov 2026 | Singapore Department of Statistics | https://www.livinginflation.org/calendar/ | calendar aggregator citing SingStat |
| KEN | 2026-12-31 | Dec 2026 | KNBS | https://www.livinginflation.org/calendar/ | calendar aggregator citing KNBS (Nov 2026 already released 30 Nov) |
| AUS | 2027-01-06 | Nov 2026 | Australian Bureau of Statistics | https://www.abs.gov.au/release-calendar/future-releases-calendar/202701/rcc_economy | official ABS future releases calendar January 2027 |

| Country | Newer national CPI print | Period | Source | Verification |
|---|---|---|---|---|
| NGA | 14.06% | 2026-10 | https://microdata.nigerianstat.gov.ng/index.php/catalog/154/related-materials | official NBS 'October 2026 CPI Report' PDF downloaded and read (released 2026-11-16) |
| ESP | 4.1% | 2026-11 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Fri 27 Nov 2026; not independently re-read from the statistics office |
| BEL | 5.09% | 2026-11 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Fri 27 Nov 2026; not independently re-read from the statistics office |
| KEN | 7.6% | 2026-11 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Mon 30 Nov 2026; not independently re-read from the statistics office |
| URY | 5.04% | 2026-11 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Thu 03 Dec 2026; not independently re-read from the statistics office |
| VNM | 3.14% | 2026-11 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Thu 03 Dec 2026; not independently re-read from the statistics office |
| PHL | 7.4% | 2026-11 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Fri 04 Dec 2026; not independently re-read from the statistics office |
| THA | 2.83% | 2026-11 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Fri 04 Dec 2026; not independently re-read from the statistics office |
| TUR | 30.08% | 2026-11 | https://www.investing.com/economic-calendar/turkish-cpi-871 | news/calendar sites (investing.com, capital.com.tr) quoting TÜİK 30.08%; not re-read from tuik.gov.tr |
| GHA | 5.4% | 2026-11 | https://gna.org.gh/2026/12/inflation-eases-to-5-4-per-cent-in-november/ | Ghana News Agency report quoting GSS 5.4%; not re-read from statsghana.gov.gh |
| IDN | 3.01% | 2026-11 | https://www.bps.go.id/id/pressrelease/2026/12/01/170382/inflasi-year-on-year--y-on-y--pada-november-2026-sebesar-3-01-persen-.html | BPS press-release title in search results (page itself returned 403 to this box) |
| GTM | 4.38% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Mon 09 Nov 2026; not independently re-read from the statistics office |
| TZA | 4.25% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Mon 09 Nov 2026; not independently re-read from the statistics office |
| SEN | 1.6% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Tue 10 Nov 2026; not independently re-read from the statistics office |
| NER | 3.3% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Tue 10 Nov 2026; not independently re-read from the statistics office |
| XKX | 7.1% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Tue 10 Nov 2026; not independently re-read from the statistics office |
| BRA | 4.63% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Thu 12 Nov 2026; not independently re-read from the statistics office |
| IND | 6.09% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Thu 12 Nov 2026; not independently re-read from the statistics office |
| CAN | 3.08% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Mon 16 Nov 2026; not independently re-read from the statistics office |
| JAM | 8.2% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Mon 16 Nov 2026; not independently re-read from the statistics office |
| ECU | 1.39% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Tue 17 Nov 2026; not independently re-read from the statistics office |
| PAN | 3.29% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Tue 17 Nov 2026; not independently re-read from the statistics office |
| AUT | 3.6% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Wed 18 Nov 2026; not independently re-read from the statistics office |
| MAC | 1.49% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Fri 20 Nov 2026; not independently re-read from the statistics office |
| JPN | 2.3% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Fri 20 Nov 2026; not independently re-read from the statistics office |
| SGP | 1.9% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Mon 23 Nov 2026; not independently re-read from the statistics office |
| SUR | 7.2% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Tue 24 Nov 2026; not independently re-read from the statistics office |
| BHR | 4.0% | 2026-10 | https://www.livinginflation.org/calendar/ | calendar aggregator livinginflation.org showing published actual, release Thu 26 Nov 2026; not independently re-read from the statistics office |