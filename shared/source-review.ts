const sourceFieldLabels: Record<string, string> = {
  name: 'Name',
  area: 'Area',
  postcode: 'Postcode',
  priceFrom: 'Development starting price',
  unitPrices: 'Bedroom starting prices',
  bedrooms: 'Bedroom options',
  propertyTypes: 'Property types',
  images: 'Photography',
  videos: 'Videos',
  description: 'Description',
  amenities: 'Key features',
  lat: 'Latitude',
  lng: 'Longitude',
  status: 'Availability',
  translations: 'Translations',
  sourceUrl: 'JLL listing link',
};

export const sourceFieldName = (field: string) => sourceFieldLabels[field] ?? field;
