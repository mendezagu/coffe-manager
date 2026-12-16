// De qué tipo es un insumo, por su nombre. Primero manda lo que eligió la persona en insumos parecidos; después, el diccionario.

export const DEFAULT_CATEGORIES = [
  'Lácteos',
  'Fiambres',
  'Carnes y pescados',
  'Verduras y frutas',
  'Panificados',
  'Almacén',
  'Bebidas',
  'Congelados',
  'Limpieza',
  'Descartables',
];

// Cada entrada es el comienzo de una palabra (o de varias seguidas), sin acentos: "tomate" también agarra "tomates".
const WORDS: Record<string, string> = {
  Lácteos: 'leche,queso,muzza,mozza,muza,crema,manteca,yogur,ricota,provolone,provoleta,sardo,reggianito,parmesano,roquefort,cheddar,danbo,tybo,gouda,brie,mascarpone,huevo',
  Fiambres: 'jamon,salame,salamin,mortadela,panceta,bondiola,paleta,fiambre,lomito ahumado,pastron,longaniza,cantimpalo,pepperoni,salchicha',
  'Carnes y pescados': 'carne,pollo,asado,bife,lomo,nalga,peceto,cuadril,vacio,entrana,matambre,roast,picada,cerdo,carre,costilla,chorizo,morcilla,suprema,pechuga,muslo,pata muslo,pescado,merluza,salmon,atun fresco,camaron,langostino,calamar,rabas,cordero,molida',
  'Verduras y frutas': 'tomate,lechuga,cebolla,papa,batata,zanahoria,morron,pimiento,ajo,zapallo,zapallito,calabaza,berenjena,acelga,espinaca,rucula,apio,puerro,perejil,albahaca,choclo,champin,palta,limon,naranja,manzana,banana,frutilla,durazno,pera,uva,anana,kiwi,arandano,verdeo,brocoli,coliflor,pepino,repollo,remolacha,jengibre,menta,verdura,fruta',
  Panificados: 'pan,panes,pancito,baguette,figazza,medialuna,factura,croissant,budin,bizcochuelo,tostada,prepizza,pre pizza,tapa,tapas,masa,fugazza,chipa,brioche,ciabatta',
  Almacén: 'harina,azucar,sal,aceite,vinagre,arroz,fideo,pasta,cafe,te,yerba,cacao,chocolate,dulce,mermelada,miel,salsa,pure,extracto,mayonesa,ketchup,mostaza,oregano,pimienta,pimenton,aji molido,comino,canela,vainilla,levadura,polenta,avena,lenteja,garbanzo,poroto,arveja,aceituna,pan rallado,rebozador,fecula,almidon,maicena,galletita,nuez,nueces,almendra,mani,coco rallado,edulcorante,caldo,especia,provenzal,laurel,atun,picles,conserva,granola,semilla,leche en polvo,leche condensada,leche de coco,grasa',
  Bebidas: 'agua,gaseosa,coca,sprite,fanta,pepsi,seven,7up,paso de los toros,tonica,soda,jugo,cerveza,vino,malbec,cabernet,champagne,espumante,fernet,gin,vodka,whisky,ron,campari,aperol,gancia,cinzano,vermut,licor,energizante,red bull,speed,monster,gatorade,powerade,aquarius,levite,cepita,quilmes,brahma,heineken,stella,corona,andes,patagonia,limoncello,sidra,tequila,mezcal,cachaca,pisco,cognac,conac,brandy,grappa,amaretto,sambuca,jagermeister,oporto,jerez,sake,cynar,amargo obrero,ginger ale,te helado,barril de cerveza,jarabe,granadina',
  Congelados: 'hielo,helado,bastones',
  Limpieza: 'lavandina,detergente,desengrasante,jabon,limpia,limpiador,desinfectante,trapo,esponja,virulana,rejilla,escoba,secador,lustramueble,insecticida,alcohol en gel,alcohol,papel higienico,bolsa de residuo,bolsas de residuo,bolsa de consorcio,bolsas de consorcio,guante',
  Descartables: 'vaso,servilleta,sorbete,pajita,bandeja,caja,cajas,bolsa,film,papel aluminio,papel manteca,rollo,envase,pote,tapita,cubierto descartable,cucharita,revolvedor,mantel,individual,blonda,descartable,carton',
};

// Palabras cortas que también empiezan otras ("sal" / "salame", "pan" / "panceta"): valen solo enteras, con o sin plural
const WHOLE = new Set(['pan', 'panes', 'sal', 'te', 'ron', 'gin', 'ajo', 'pera', 'uva', 'mani', 'papa', 'pata', 'tapa', 'tapas', 'masa', 'pasta', 'coca', 'soda', 'vino', 'agua', 'pure', 'lomo', 'nuez', 'caja', 'cajas', 'pote', 'film', 'andes', 'speed', 'seven']);
// Lo que se ignora al comparar nombres entre sí
const FILLER = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'sin', 'para', 'por', 'un', 'una', 'y', 'x', 'kg', 'g', 'gr', 'l', 'lt', 'ml', 'cc', 'u', 'pack', 'caja', 'bolsa']);

function clean(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

const ENTRIES = Object.entries(WORDS).flatMap(([category, list]) =>
  list.split(',').map((word) => ({
    category,
    length: word.length,
    pattern: new RegExp(`(^| )${word}` + (WHOLE.has(word) ? '(s|es)?( |$)' : '')),
  })),
);

function fromDictionary(name: string): string | null {
  if (/(^| )(congelad|freezad)/.test(name)) return 'Congelados';
  // En castellano lo que es la cosa va adelante ("salsa de tomate", "jugo de naranja"): gana la palabra que aparece primero
  let best: { category: string; at: number; length: number } | null = null;
  for (const e of ENTRIES) {
    const m = e.pattern.exec(name);
    if (!m) continue;
    const at = m.index + m[1].length;
    if (!best || at < best.at || (at === best.at && e.length > best.length)) best = { category: e.category, at, length: e.length };
  }
  return best ? best.category : null;
}

function keyWords(name: string): string[] {
  return name.split(' ').filter((w) => w.length > 1 && !FILLER.has(w) && !/^\d+$/.test(w));
}

type Known = { name: string; category?: string | null };

/** La categoría que se le propone a un insumo con ese nombre, o '' si no se reconoce. */
export function guessCategory(name: string, known: Known[] = []): string {
  const target = clean(name);
  if (!target) return '';
  const words = keyWords(target);
  const learned = known
    .filter((k) => !!k.category)
    .map((k) => ({ category: k.category as string, words: keyWords(clean(k.name)) }))
    .filter((k) => k.words.length);

  // 1. uno que ya clasificaste y cuyo nombre está entero adentro de este ("leche de coco" → "leche de coco light")
  const contained = learned
    .filter((k) => k.words.every((w) => words.includes(w)))
    .sort((a, b) => b.words.length - a.words.length)[0];
  if (contained) return contained.category;

  // 2. el diccionario
  const known_ = fromDictionary(target);
  if (known_) return known_;

  // 3. no lo conoce el diccionario, pero empieza igual que uno que clasificaste (la marca: "La Serenísima…")
  const brand = words[0];
  if (brand && brand.length >= 4) {
    const same = learned.find((k) => k.words[0] === brand);
    if (same) return same.category;
  }
  return '';
}

/** La que se muestra: la elegida o, si todavía nadie eligió, la sugerida. */
export function categoryOf(item: Known, known: Known[]): string {
  return item.category || guessCategory(item.name, known);
}

export function categoryOptions(known: Known[]): string[] {
  const own = new Set(known.map((k) => k.category || '').filter((c) => c && !DEFAULT_CATEGORIES.includes(c)));
  return [...DEFAULT_CATEGORIES, ...[...own].sort((a, b) => a.localeCompare(b, 'es'))];
}
