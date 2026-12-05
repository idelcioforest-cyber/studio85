import { StoreGeoService } from '../src/modules/store/store-geo.service';

/** Mapa do CEP com os serviços simulados (sem rede) */
describe('Posição do CEP para a tele', () => {
  const realFetch = global.fetch;
  let calls: string[] = [];

  const respond = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

  afterEach(() => {
    global.fetch = realFetch;
    calls = [];
  });

  it('AwesomeAPI sem cota: usa a rua do CEP no OpenStreetMap e descansa o AwesomeAPI', async () => {
    global.fetch = jest.fn((input: string | URL | Request) => {
      const url = String(input);
      calls.push(new URL(url).host);
      if (url.includes('awesomeapi')) return respond(429, { code: 'QuotaExceeded' });
      if (url.includes('nominatim')) return respond(200, [{ lat: '-30.0783849', lon: '-51.2049', address: {} }]);
      return respond(404, {});
    }) as typeof fetch;

    const geo = new StoreGeoService();
    const point = await geo.locateCep('91720-090', { street: 'Rua Professor Carvalho Freitas', city: 'Porto Alegre', state: 'RS' });
    expect(point).toEqual({ lat: -30.0783849, lng: -51.2049 });
    expect(calls).toEqual(['cep.awesomeapi.com.br', 'nominatim.openstreetmap.org']);
    // Nunca usa as coordenadas do BrasilAPI (erram bairros inteiros em Porto Alegre)
    expect(calls).not.toContain('brasilapi.com.br');

    calls = [];
    await geo.locateCep('91740460', { street: 'Rua Amapá', city: 'Porto Alegre', state: 'RS' });
    expect(calls).toEqual(['nominatim.openstreetmap.org']);
  });

  it('AwesomeAPI respondendo: fica com o trecho do CEP e não consulta a rua', async () => {
    global.fetch = jest.fn((input: string | URL | Request) => {
      const url = String(input);
      calls.push(new URL(url).host);
      if (url.includes('awesomeapi')) return respond(200, { lat: '-30.0787172', lng: '-51.2042333' });
      return respond(500, {});
    }) as typeof fetch;

    const geo = new StoreGeoService();
    expect(await geo.locateCep('91720090', { street: 'Rua Professor Carvalho Freitas', city: 'Porto Alegre', state: 'RS' })).toEqual({ lat: -30.0787172, lng: -51.2042333 });
    expect(calls).toEqual(['cep.awesomeapi.com.br']);
  });

  it('Sem AwesomeAPI e sem nome de rua: não inventa posição', async () => {
    global.fetch = jest.fn(() => respond(429, {})) as typeof fetch;
    expect(await new StoreGeoService().locateCep('91720090')).toBeNull();
  });
});
