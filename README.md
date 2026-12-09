# GridPin node for n8n

Geocoding with a GridPin server that you run yourself: one data file per country. Countries with a file: Australia,
Belgium, Brazil, Canada, Czechia, France, Germany, Italy, Mexico, the Netherlands, New Zealand, Poland, Serbia, Spain
and the United States. An address or a point anywhere else gets an empty result. On n8n Cloud the node needs a GridPin
server that n8n Cloud can reach over the internet.

The node has two operations:

- **Geocode**: an address in each item becomes a point with its street, house number, postcode, place and region.
- **Reverse Geocode**: a latitude and longitude in each item become the nearest address.

Nothing leaves your network except the requests to the server URL you set. There is no API key.

## Install

In n8n: **Settings → Community Nodes → Install**, package name `@gridpin/n8n-nodes-gridpin`.

## Start a server

```sh
pip install gridpin
gridpin serve "$(gridpin-fetch rs)" --host 0.0.0.0 --port 8080
```

or with Docker (the tag is the country: `au be br ca cz de es fr it mx nl nz pl rs us`; the image is linux/amd64):

```sh
docker run -p 8080:8080 ghcr.io/gridpin/gridpin:rs
```

Replace `rs` with the code of your country. Setup for each platform: <https://gridpin.dev/docs>.

## Use

1. Add the **GridPin** node after the node that gives you addresses or points.
2. **Server URL**: the address n8n uses to reach the server, for example `http://127.0.0.1:8080`, or
   `http://gridpin:8080` when both run in one Docker network.
3. **Geocode**: **Address** defaults to `{{ $json.address }}`. **Reverse Geocode**: **Latitude** and **Longitude**
   default to `{{ $json.lat }}` and `{{ $json.lon }}`.

Each item keeps its fields and gets a new one, `gridpin` by default (**Options → Output Field**):

```json
{
  "address": "Terazije 26, Beograd",
  "gridpin": {
    "lat": 44.8123867,
    "lon": 20.4609562,
    "street": "Terazije",
    "housenumber": "26",
    "postcode": "",
    "commune": "Stari Grad",
    "region": "Grad Beograd",
    "precision": "house",
    "confidence": 0.94,
    "match_level": "PointAddress",
    "match_status": "M",
    "weak": false
  }
}
```

`gridpin` is `null` when nothing was found. `precision` says what the point is (`house`, `street`, `city` and so on),
and `weak: true` marks an answer that is only a guess: filter on these before you trust a point. Geocode sends the
addresses of up to 100 items in one request (**Options → Batch Size**).

If the server is not running, the node stops with "GridPin server not reachable at …". With **On Error → Continue**,
each item carries the message in `error` instead.

## Licence

This node package is under the MIT licence. The GridPin engine and the country data files have their own licences:
<https://github.com/gridpin/gridpin>.

Questions: contact@gridpin.dev
