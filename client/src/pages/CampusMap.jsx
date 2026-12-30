import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader } from '../components/Page.jsx';

// Both maps were drawn by the campus Journalism Club, who supplied them as PDFs.
const MAPS = [
  {
    title: 'Whole campus',
    src: '/maps/campus-map.jpg',
    width: 2342,
    height: 1755,
    alt:
      'Illustrated map of the whole campus. The entrance is at the top left, with the library and the old and new ' +
      'academic blocks below it. The Old Football Ground (OFG), where the food stalls are, is in the middle, next to ' +
      'the rock garden, the kabaddi ground and the volleyball courts. Hostels: Valmiki, Shankar, Vyas and Vishwakarma ' +
      'at the top; Krishna, Ram, Ganga, Gandhi, Budh, Gautam, Meera and Malviya at the bottom. Mess 1 and Mess 2, ' +
      'Connaught Place, the medical centre, the SAC, the pool and the sports grounds are at the bottom right.',
  },
  {
    title: 'Academic blocks',
    src: '/maps/academic-blocks-map.jpg',
    width: 1240,
    height: 1755,
    alt:
      'Illustrated map of the academic area. H, I, J and K blocks stand around the chess courtyard at the top. The ' +
      'auditorium is in the middle. Below it, F and G blocks frame the lawns, with the OAT on the left and the ' +
      'library on the right. C block is south of the lawns, with B and D blocks either side and A and E blocks ' +
      'further down. The makerspace and prototyping lab is on the far left.',
  },
];

export default function CampusMap() {
  useDocumentTitle('Campus map');

  return (
    <>
      <PageHeader title="Campus map" subtitle="Find your way to venues, stalls and hostels." />
      <div className="map-grid">
        {MAPS.map((map, index) => (
          <Card
            key={map.src}
            title={map.title}
            className="map-card"
            actions={
              <a href={map.src} target="_blank" rel="noreferrer">
                Open full size
              </a>
            }
          >
            <figure className="map-figure">
              <img
                className="map-image"
                src={map.src}
                width={map.width}
                height={map.height}
                alt={map.alt}
                loading={index === 0 ? 'eager' : 'lazy'}
                decoding="async"
              />
              <figcaption className="credit">Map by the Journalism Club</figcaption>
            </figure>
          </Card>
        ))}
      </div>
    </>
  );
}
