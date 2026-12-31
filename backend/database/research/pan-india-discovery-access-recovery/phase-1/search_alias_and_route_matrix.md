# Search Alias and Canonical Route Matrix (Phase 1 Research Only)

> **Status:** Research specification only. ZERO code or route changes made in Phase 1.
> **Approved Direction (D1 & D2):** Option A — canonical `State → District → tourist_places` hierarchy with verified search aliases. No City/Hub table or route. `/discover` will host `ExploreFeaturesHero`; `/explore` will eventually redirect to `/states`; `/explore/perfect-match` stays protected.

## 1. Verified Alias & Route Matrix (All 15 Legacy Destinations)

| Input Alias(es) | Canonical Entity | State Slug | District Slug(s) | Recommended Route(s) | Ambiguity / Namesake Risk | Evidence |
|---|---|---|---|---|---|---|
| `udaipur`, `city of lakes` | District `Udaipur` | `rajasthan` | `udaipur` | `/state/rajasthan/udaipur`, `/state/rajasthan/udaipur/places` | Low (do not merge with Chhota Udaipur, Gujarat) | Live DB `id=566` |
| `rishikesh`, `yoga capital` | **Multi-district** | `uttarakhand` | `dehradun`, `tehri-garhwal` *(+ note `pauri-garhwal`)* | Show grouped matches pointing to `/state/uttarakhand/dehradun/places?search=rishikesh` & `/state/uttarakhand/tehri-garhwal/places?search=rishikesh` | **HIGH:** West bank (Triveni Ghat, Bharat Mandir) = Dehradun; Tapovan/Kunjapuri/Neer Garh = Tehri Garhwal; east bank (Beatles Ashram, Swarg Ashram, Parmarth Niketan) = Pauri Garhwal (`id=734`) | `dehradun.nic.in`, `tehri.nic.in` |
| `hampi`, `vijayanagara ruins` | District `Vijayanagara` | `karnataka` | `vijayanagara` | `/state/karnataka/vijayanagara/places?search=hampi` | Low (carved from Ballari; keep Vijayanagara canonical) | UNESCO 241, Live DB `id=309` |
| `munnar` | District `Idukki` | `kerala` | `idukki` | `/state/kerala/idukki/places?search=munnar` | Medium (Top Station straddles TN/Theni; Anamudi core restricted) | `keralatourism.org`, Live DB `id=314` |
| `andaman`, `andaman islands`, `port blair`, `sri vijaya puram`, `havelock`, `swaraj dweep` | UT `Andaman and Nicobar Islands` | `andaman-and-nicobar-islands` | `south-andaman`, `north-and-middle-andaman` *(note `nicobar` restricted)* | `/state/andaman-and-nicobar-islands` | Medium (Port Blair renamed Sri Vijaya Puram on 2024-09-13; Nicobar dominated by Tribal Reserves) | PIB 2024-09-13, `andamannicobar.gov.in` |
| `leh`, `leh ladakh`, `ladakh` | UT `Ladakh` / District `Leh` | `ladakh` | `leh` *(distinct from `kargil`)* | `ladakh` → `/state/ladakh`; `leh`/`leh ladakh` → `/state/ladakh/leh` | Medium (do not equate entire UT with Leh district) | `leh.nic.in`, Live DB `34/779` |
| `goa`, `north goa`, `south goa`, `kushavati` | State `Goa` | `goa` | `north-goa`, `south-goa`, `kushavati` | `goa` → `/state/goa`; district aliases → `/state/goa/:districtSlug` | **HIGH:** Dec 31, 2025 reorganization carved `kushavati` (Quepem, Sanguem, Dharbandora, Canacona) out of South Goa | Goa Notification `16/29/1/2023-Rev-I/3259` |
| `varanasi`, `kashi`, `banaras`, `benares` | District `Varanasi` | `uttar-pradesh` | `varanasi` | `/state/uttar-pradesh/varanasi`, `/state/uttar-pradesh/varanasi/places` | Low (avoid colliding with "Dakshina Kashi" epithets on AP/KA/WB temple records) | `varanasi.nic.in`, `kashi.gov.in` |
| `manali` | District `Kullu` | `himachal-pradesh` | `kullu` | `/state/himachal-pradesh/kullu/places?search=manali` | Medium (Atal Tunnel exits to Lahaul & Spiti; Rohtang Pass border) | `hpkullu.nic.in`, `rohtangpermits.hp.gov.in` |
| `jaipur`, `pink city` | District `Jaipur` | `rajasthan` | `jaipur` | `/state/rajasthan/jaipur`, `/state/rajasthan/jaipur/places` | **CRITICAL NAMESAKE:** Must NOT return `Joypur` C.D. Block in Purulia (`WB`, ~23.43°N, 86.13°E) or Joypur in Bankura (`WB`) | Live DB `id=546`, Batch 01 / Purulia separation |
| `alleppey`, `alappuzha` | District `Alappuzha` | `kerala` | `alappuzha` | `/state/kerala/alappuzha`, `/state/kerala/alappuzha/places` | Low — official rename `GO(P) No.133/90/RD` (`1990-02-07`); do NOT create duplicate Alleppey district | `alappuzha.nic.in` |
| `amritsar` | District `Amritsar` | `punjab` | `amritsar` | `/state/punjab/amritsar`, `/state/punjab/amritsar/places` | Low (distinct from Golden Temple Madikeri, Karnataka) | `amritsar.nic.in`, `sgpc.net` |
| `shillong` | District `East Khasi Hills` | `meghalaya` | `east-khasi-hills` | `/state/meghalaya/east-khasi-hills`, `/state/meghalaya/east-khasi-hills/places?search=shillong` | Medium (Umiam Lake belongs to `ri-bhoi`, NOT `east-khasi-hills`) | `eastkhasihills.gov.in`, `ribhoi.gov.in` |
| `jaisalmer`, `golden city` | District `Jaisalmer` | `rajasthan` | `jaisalmer` | `/state/rajasthan/jaisalmer`, `/state/rajasthan/jaisalmer/places` | Low | Live DB `id=547` |
| `gokarna` | District `Uttara Kannada` | `karnataka` | `uttara-kannada` | `/state/karnataka/uttara-kannada/places?search=gokarna` | Low | `uttarakannada.nic.in` |

## 2. Current Search & Serializer Legacy URL Findings (Read-Only Inspection)

- `backend/src/models/Search.js`:
  - Lines 49: emits `s.button_url || /west-bengal.html?state=${s.slug}` (should canonicalize to `/state/${s.slug}` in Phase 2).
  - Line 97: emits `/district.html?name=${d.slug}&state=${d.state_slug}` (should canonicalize to `/state/${d.state_slug}/${d.slug}`).
  - Line 165: falls back to `/top-places.html` when slugs are absent (canonical `/state/:s/:d/places/:p` when present).
- `backend/src/utils/serializer.js` lines 77 & 91: `serializeState` defaults `url`/`buttonUrl` to `west-bengal.html?state=${slug}`.
- `frontend/src/data/searchData.js` lines 53–56, 58: **unused dead module** containing 5 cities (`Udaipur`, `Rishikesh`, `Hampi`, `Munnar`, `Manali`) pointing to `/explore`; omitted `Alleppey`, `Jaisalmer`, `Gokarna`, `Shillong`.
- `frontend/src/components/DestinationModal.jsx` lines 70–75: hardcodes `Darjeeling` / `West Bengal` → `/district/darjeeling?state=west-bengal`, all other 15 legacy cards → `/coming-soon?title=...`.

## 3. Recommended Phase 2 Alias Behavior (No Implementation Yet)
1. Maintain a small, deterministic, code-side search alias registry inside backend `SearchModel` (no new DB table required under D2 Option A), mapping normalized query terms to canonical `state_slug` / `district_slug` targets and surfacing `alternative_names` on `tourist_places`.
2. For `rishikesh`: return matching Dehradun AND Tehri Garhwal district/place results clearly labeled with their real district names (never falsely attributing all of Rishikesh to one district).
3. For `jaipur`: rank exact state/district `Jaipur, Rajasthan` above any partial `Joypur` WB locality names, and display state name explicitly in autocomplete subtitles.
4. Keep `/explore/perfect-match` unaffected and ensure `Navbar.jsx` active-state check does not mis-highlight `/states` or `/discover`.
