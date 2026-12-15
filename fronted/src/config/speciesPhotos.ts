export const SPECIES_PHOTO_BASE_URL = 'https://felidae.oss-cn-beijing.aliyuncs.com/images'

// Snapshot of the local images directory, verified on 2026-12-10.
// Each species folder contains consecutive files named 1.jpg through N.jpg.
// Update the count when adding or removing photos; keep numbering consecutive.
export const speciesPhotoCounts: Readonly<Record<string, number>> = {
  'mdd:1005979': 7,
  'mdd:1005980': 3,
  'mdd:1005981': 7,
  'mdd:1005982': 1,
  'mdd:1005983': 5,
  'mdd:1005984': 4,
  'mdd:1005985': 6,
  'mdd:1005986': 6,
  'mdd:1005987': 7,
  'mdd:1005988': 7,
  'mdd:1005989': 7,
  'mdd:1005990': 7,
  'mdd:1005991': 7,
  'mdd:1005992': 7,
  'mdd:1005993': 3,
  'mdd:1005995': 3,
  'mdd:1005996': 7,
  'mdd:1005997': 6,
  'mdd:1005998': 7,
  'mdd:1005999': 4,
  'mdd:1006001': 7,
  'mdd:1006002': 6,
  'mdd:1006003': 7,
  'mdd:1006004': 7,
  'mdd:1006005': 7,
  'mdd:1006006': 7,
  'mdd:1006007': 7,
  'mdd:1006008': 7,
  'mdd:1006009': 7,
  'mdd:1006010': 7,
  'mdd:1006011': 6,
  'mdd:1006012': 7,
  'mdd:1006013': 5,
  'mdd:1006014': 5,
  'mdd:1006015': 7,
  'mdd:1006016': 7,
  'mdd:1006017': 7,
  'mdd:1006018': 6,
  'mdd:1006019': 2,
  'mdd:1006020': 7,
  'mdd:1006021': 7,
  'mdd:1006022': 6,
  'mdd:1006023': 7,
  'mdd:1006024': 7,
  'mdd:1006848': 7,
}

// Unknown species have no photos. URLs are ordered by numeric filename.
export function getSpeciesPhotoUrls(speciesId: string): string[] {
  const count = Object.hasOwn(speciesPhotoCounts, speciesId) ? speciesPhotoCounts[speciesId] ?? 0 : 0
  const folder = speciesId.replace(/^mdd:/, '')
  return Array.from({ length: count }, (_, index) =>
    `${SPECIES_PHOTO_BASE_URL}/${folder}/${index + 1}.jpg`)
}

export function getSpeciesThumbnail(speciesId: string) {
  const photo = getSpeciesPhotoUrls(speciesId)[0]
  return photo && `${photo}?x-oss-process=image/resize,m_fill,w_120,h_120`
}
