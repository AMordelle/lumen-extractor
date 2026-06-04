# Lumen Extractor (Prototipo 1)

Extractor visual de texto bíblico desde imágenes escaneadas usando **OpenAI Responses API** con visión (sin OCR tradicional).

## Configuración

1. Instala dependencias:

```bash
npm install
```

2. Configura tu clave:

```bash
export OPENAI_API_KEY="tu_api_key"
```

## Ejecutar una imagen

```bash
npm run extract -- AI156_0005.jpg
```

El script procesa **una sola imagen por ejecución** y la busca dentro de `AI156_images/`.

## Flujo actual

1. Primera pasada: extracción visual estructurada del texto bíblico.
2. Validación local estricta del JSON extraído.
3. Detección de señales de riesgo del extractor (versículos y warnings).
4. Segunda pasada: **auditor visual dirigido** solo sobre segmentos riesgosos.
5. Integración de hallazgos en `output/review/` sin corregir automáticamente el contenido extraído.

## Esquema estructural por secciones (`sections[]`)

Ahora la salida principal está diseñada para páginas que pueden contener transición de capítulo en una misma imagen.

En lugar de depender de `book`, `chapter` y `verses` a nivel raíz, el JSON usa:

- `sections[]` (fuente principal)
- cada sección incluye su propio:
  - `book` (`string|null`)
  - `chapter` (`int|null`)
  - `verses[]`

Esto permite modelar correctamente casos como:

- cierre de un capítulo y comienzo del siguiente en la misma página;
- fragmentos bíblicos parciales sin numeración visible;
- continuidad desde página anterior y hacia página siguiente.
- transición basada en coherencia estructural incluso cuando el encabezado visual sea ambiguo.

### Estructura resumida

```json
{
  "image": "AI156_0019.jpg",
  "page_type": "mixed_biblical_and_notes",
  "sections": [
    {
      "book": "Génesis",
      "chapter": 1,
      "verses": [
        {
          "verse": 25,
          "text": "...",
          "is_partial": false,
          "position": "complete_on_page",
          "uncertain_words": [],
          "requires_review": false,
          "review_notes": []
        }
      ]
    }
  ]
}
```

Si no se puede determinar con certeza el libro o capítulo, se usa `null` en el campo correspondiente de esa sección.

## Coherencia estructural de capítulos (PR9.1)

La detección de capítulos **no depende solo de encabezados visuales**. El extractor combina:

- secuencia de versículos;
- reinicios de numeración (`verse=1`);
- continuidad narrativa/documental;
- encabezados visibles como evidencia secundaria.

Reglas operativas:

- un reinicio `verse=1` dentro de una misma sección se trata como señal fuerte de posible nueva sección/capítulo;
- retrocesos de versículo (ej. `7:6 → 7:1`, `5:15 → 5:3`) se marcan como inconsistencias estructurales;
- si la estructura no permite determinar capítulo con confianza, se prefiere `chapter=null` antes que inventar capítulo;
- incoherencias significativas generan warnings estructurales y fuerzan `requires_manual_review=true`.

## Campo `position` por versículo

Cada versículo/framento debe incluir `position` con uno de estos valores:

- `complete_on_page`
- `starts_on_page`
- `continues_from_previous_page`
- `continues_on_next_page`
- `fragment_without_visible_number`

Uso operativo:

- fragmento al inicio sin numeración visible: `verse=null` y `position=fragment_without_visible_number` o `continues_from_previous_page`;
- versículo cortado al final: `is_partial=true` y `position=continues_on_next_page`.

Regla adicional importante:

- si hay fragmento bíblico visible al inicio de página, debe representarse estructuralmente en `sections[].verses[]` (no solo como warning), sin completar texto faltante.

## Salidas

Se generan archivos en:

- `output/raw_responses/`: respuesta cruda completa de la extracción.
- `output/pages_json/`: JSON validado localmente de la extracción.
- `output/audit/`: respuesta estructurada del auditor visual de fidelidad.
- `output/review/`: resumen de revisión manual con incidencias del extractor y sospechas del auditor.
- `output/ranges/`: resumen de extracción por rango con páginas procesadas y omitidas.


## Nomenclatura de archivos

A partir de PR13, todos los artefactos generados usan nombres cortos, estables y predecibles. La raíz de una página es el identificador de la imagen sin extensión, por ejemplo `AI156_0018`. La raíz documental de un lote siempre usa la primera y la última página efectiva del proceso, separadas por doble guion bajo: `AI156_0018__AI156_0032`.

Convención por carpeta:

- `output/pages_json/`: una página validada por archivo, por ejemplo `AI156_0018.json`, `AI156_0019.json`, `AI156_0020.json`.
- `output/review/`: resumen de revisión manual por página, por ejemplo `AI156_0018.review.json` o `AI156_0019.review.json`.
- `output/review-summary/`: concentrados de revisión manual por rango basados en la extracción, por ejemplo `AI156_0018__AI156_0073.review-summary.json` y `AI156_0018__AI156_0073.review-summary.md`.
- `output/review-final/`: concentrados oficiales de revisión final basados en el documento ensamblado, por ejemplo `AI156_0018__AI156_0073.review-final.json` y `AI156_0018__AI156_0073.review-final.md`.
- `output/audit/`: respuesta del auditor visual solo cuando la auditoría se ejecuta, por ejemplo `AI156_0018.audit.json` o `AI156_0019.audit.json`.
- `output/continuity/`: continuidad de un lote, por ejemplo `AI156_0018__AI156_0032.json`.
- `output/ranges/`: resumen de clasificación/extracción de un rango, por ejemplo `AI156_0018__AI156_0050.range.json`.
- `output/document/`: documento ensamblado del mismo lote, con la misma raíz visual que continuidad, por ejemplo `AI156_0018__AI156_0032.json`.
- `output/export/`: exportaciones legibles con la misma raíz documental, por ejemplo `AI156_0018__AI156_0032.md`, `AI156_0018__AI156_0032.txt` y `AI156_0018__AI156_0032.pdf`.

No se agregan timestamps, hashes, cantidad de páginas ni sufijos redundantes a los nombres de salida. Si un proceso recibe varias páginas, el rango canónico se calcula exclusivamente con la primera y la última página del lote (`AI156_0018 AI156_0019 AI156_0020 AI156_0021` → `AI156_0018__AI156_0021`).

Los comandos siguen aceptando rutas explícitas y nombres base simples. Cuando es razonable, las etapas derivadas conservan compatibilidad de lectura con archivos existentes de convenciones anteriores, pero las nuevas salidas se escriben con la nomenclatura PR13.


## Extracción por rango con clasificación previa (PR14)

Para procesar varias imágenes consecutivas sin decidir manualmente cuáles omitir, usa:

```bash
npm run extract-range -- AI156_0018 AI156_0050
```

También puedes pasar los extremos con extensión:

```bash
npm run extract-range -- AI156_0018.jpg AI156_0050.jpg
```

El comando resuelve todas las imágenes dentro de `AI156_images/`. Los extremos del rango deben compartir prefijo y ancho numérico; por ejemplo, `AI156_0018` a `AI156_0050` se expande como `AI156_0018.jpg`, `AI156_0019.jpg`, ..., `AI156_0050.jpg`.

Flujo operativo:

1. Expande el rango de imágenes.
2. Clasifica cada página con el mismo proveedor visual antes de extraer.
3. Extrae automáticamente solo páginas clasificadas como `biblical_text`.
4. Omite `illustration`, `blank` y `non_biblical_text`.
5. Marca `uncertain` como omitida con `requires_manual_review=true`.
6. Guarda un resumen en `output/ranges/`.

Flujo recomendado después de procesar un rango:

```bash
npm run extract-range -- AI156_0018 AI156_0073
npm run continuity -- output/ranges/AI156_0018__AI156_0073.range.json
npm run build-document -- output/ranges/AI156_0018__AI156_0073.range.json
npm run export-document -- AI156_0018__AI156_0073
npm run export-pdf -- AI156_0018__AI156_0073
```

`continuity` y `build-document` leen `processed[]` del `.range.json`, toman únicamente páginas con `status="extracted"` o `status="already_extracted"`, ignoran `skipped[]` y conservan el orden registrado por `extract-range`. Así no reconstruyen el rango físico completo ni procesan páginas omitidas.

La clasificación previa es conservadora y devuelve:

- `biblical_text`: página con versículos bíblicos visibles o fragmentos bíblicos útiles;
- `illustration`: página principalmente visual sin versículos útiles;
- `blank`: página vacía o sin contenido útil;
- `non_biblical_text`: texto visible no correspondiente a versículos útiles;
- `uncertain`: no se pudo confirmar con suficiente certeza.

Importante: una página de inicio de libro o capítulo **sí se extrae** si contiene versículos bíblicos visibles, aunque también incluya título, advertencia, encabezado, introducción, transición de capítulo o fragmentos parciales.

Si `output/pages_json/<imagen>.json` ya existe y parece válido, `extract-range` no reextrae esa página por defecto; registra `status="already_extracted"`. Si no existe, reutiliza la extracción individual existente (`npm run extract`) para no duplicar la lógica de transcripción, auditoría ni revisión.

### Resumen de rango

Cada ejecución escribe `output/ranges/<primera>__<última>.range.json`, por ejemplo:

```json
{
  "range": {
    "from": "AI156_0018.jpg",
    "to": "AI156_0050.jpg"
  },
  "processed": [
    {
      "image": "AI156_0018.jpg",
      "classification": "biblical_text",
      "confidence": "high",
      "status": "extracted",
      "outputs": {
        "page_json": "output/pages_json/AI156_0018.json",
        "review": "output/review/AI156_0018.review.json"
      }
    }
  ],
  "skipped": [
    {
      "image": "AI156_0022.jpg",
      "classification": "illustration",
      "confidence": "medium",
      "status": "skipped",
      "requires_manual_review": false,
      "reason": "Página principalmente ilustrativa sin versículos bíblicos visibles."
    },
    {
      "image": "AI156_0023.jpg",
      "classification": "uncertain",
      "confidence": "low",
      "status": "skipped",
      "requires_manual_review": true,
      "reason": "No se pudo confirmar si contiene texto bíblico útil."
    }
  ],
  "metadata": {
    "total": 33,
    "extracted": 30,
    "already_extracted": 0,
    "skipped": 3,
    "requires_manual_review": true
  }
}
```

Interpretación:

- `processed[]` contiene páginas con texto bíblico útil que fueron extraídas o ya tenían extracción válida.
- `skipped[]` contiene omisiones explícitas; ninguna página no bíblica desaparece silenciosamente.
- `requires_manual_review=true` en una página omitida indica que la clasificación fue incierta o inválida y debe revisarse manualmente.

## Continuidades documentales locales (PR18)

Una **continuidad documental local** ocurre cuando dos fragmentos consecutivos dentro de la misma unidad documental (misma imagen, misma sección, mismo libro normalizado y mismo capítulo) muestran evidencia estructural fuerte de pertenecer a una sola entidad textual final. A diferencia de la continuidad entre páginas, que se calcula en `output/continuity/` y conecta el cierre de una página con el inicio de la siguiente, la continuidad local se resuelve durante `build-document` al materializar el documento ensamblado.

La resolución local es conservadora y genérica:

- no usa listas de páginas, libros, capítulos, versículos ni ejemplos concretos;
- no llama a OpenAI;
- no modifica imágenes ni archivos fuente en `output/pages_json/`;
- no edita `output/review/` ni `output/review-final/` existentes;
- no inventa texto ni completa contenido ausente.

Para integrar fragmentos, `build-document` exige evidencia estructural suficiente, por ejemplo una referencia explícita repetida en fragmentos consecutivos o un fragmento con referencia heredable (`verse=null` y posición de fragmento) inmediatamente después de un versículo marcado como parcial/cortado dentro de la misma sección. Cuando la evidencia alcanza ese umbral, el texto original se concatena en una única representación documental, se absorbe el fragmento local y se registra trazabilidad en `metadata.local_documentary_continuities` con:

- `reference`: referencia documental integrada (`book`, `chapter`, `verse`);
- `fragments`: origen exacto de cada fragmento (`image`, índices de sección/versículo, referencia original, posición, marca parcial y texto original);
- `result`: referencia y texto final integrado;
- `evidence`: señales estructurales que justificaron la resolución.

Si la evidencia no es suficiente, los fragmentos permanecen separados, se conserva la revisión manual y el fragmento puede seguir apareciendo en `review-final` como continuidad no resuelta, advertencia estructural o referencia pendiente. Las continuidades locales resueltas correctamente ya llegan al documento final con referencia completa y sin warnings derivados de esa continuidad, por lo que `review-final` no debe volver a reportarlas como `continuity_unresolved`, `structural_warning` ni `reference_pending`.


## Incertidumbre textual vs. incertidumbre editorial (PR19)

El pipeline distingue entre dos tipos de señales que pueden aparecer alrededor del texto extraído:

- **Incertidumbre textual**: duda real sobre una palabra, letra o lectura bíblica visible. Ejemplos: palabra borrosa, lectura ambigua, texto incompleto o fragmento ilegible. Estas señales se conservan como riesgo y pueden llegar a `review-final` como `uncertain_word`.
- **Incertidumbre editorial**: duda generada por marcadores auxiliares que no pertenecen al texto bíblico principal, como superíndices numéricos, subíndices numéricos, llamadas simples de nota al pie (`†`, `‡`, `*`) o envolturas visuales producidas por extracción alrededor de esos marcadores (por ejemplo `?¹?`, `?³?`, `?⁴?`).

Las llamadas de nota al pie y otros marcadores editoriales **no forman parte del texto bíblico final**. `build-document` mantiene intactos los JSON fuente en `output/pages_json/` y aplica la limpieza solo en el documento derivado de `output/document/`, siguiendo la política existente de no incorporar referencias editoriales al texto continuo.

Cuando una entrada de `uncertain_words`, `requires_review` o `review_notes` está formada exclusivamente por marcadores editoriales reconocibles, esa señal se filtra como incertidumbre no textual:

- no activa `metadata.requires_manual_review` por sí sola;
- no genera item final de tipo `uncertain_word` en `review-final`;
- no modifica `output/pages_json/` ni `output/review/`;
- deja trazabilidad en `metadata.editorial_uncertainties_filtered[]` con imagen, referencia, valor original y razón del filtrado.
- si el marcador aparece como una secuencia visual envuelta (por ejemplo `?³?`), elimina la secuencia completa del texto derivado salvo cuando exista una apertura `¿` pendiente antes de la secuencia; en ese caso conserva el cierre interrogativo real y registra la transformación en `metadata.editorial_uncertainty_sequences_removed[]` con `original_sequence`, `cleaned_sequence`, `original_text`, `cleaned_text` y `whether_interrogation_was_preserved`.

Antes de construir `metadata.review_signals_consolidated[]`, `build-document` clasifica las señales como editoriales puras, textuales reales o mixtas. Las señales editoriales puras provenientes de `uncertain_words` o de `review_notes` se conservan solo en metadata editorial y no generan warnings humanos. Cuando una misma duda textual aparece en más de una señal del extractor (por ejemplo en `uncertain_words` y también en `review_notes`), `build-document` la consolida como una sola advertencia textual derivada y registra el merge en `metadata.review_signals_consolidated[]`. `review-final` vuelve a deduplicar por libro normalizado, capítulo, versículo, texto y tipo para mantener una lista humana mínima y evitar duplicados técnicos.

Si la incertidumbre mezcla un marcador editorial con una palabra dudosa real, o si una palabra real sigue siendo dudosa, la revisión humana se conserva. Esta normalización no corrige palabras, no moderniza grafías y no oculta incertidumbres textuales verdaderas.

## Auditor visual de fidelidad documental

El auditor visual es una **segunda pasada dirigida** con OpenAI.

Ahora el extractor decide qué auditar: el auditor recibe solo un subconjunto mínimo (no la página completa) compuesto por:

- versículos (en `sections[].verses[]`) con `is_partial = true`;
- versículos con `uncertain_words` no vacío;
- versículos con `requires_review = true`;
- versículos con `review_notes` no vacío;
- warnings de página relacionados con corte de texto, baja legibilidad, fragmento parcial o transición compleja de página.

El auditor **no reextrae**, **no corrige automáticamente** y **no modifica** `output/pages_json/`.
Solo actúa como segunda validación visual sobre zonas ya marcadas como riesgosas para reducir falsos positivos y ruido.

Si no hay señales de riesgo, la auditoría se omite y se continúa el flujo sin error.
Si la auditoría falla o devuelve JSON inválido, el proceso principal no se rompe: se agrega un warning en `output/review/`.

## Política estricta de incertidumbre visual

El extractor prioriza la **fidelidad visual documental** por encima de la legibilidad interpretada.

Principios operativos:

- transcribir palabra por palabra lo visible;
- no adivinar ni completar palabras ambiguas por contexto;
- no modernizar grafías antiguas ni reinterpretar construcciones dudosas;
- marcar la incertidumbre en lugar de resolverla automáticamente.

Cuando exista incertidumbre visual (palabra borrosa, parcial, comprimida, deformada, antigua difícil de distinguir o ambigua), el versículo debe marcarse con:

- `requires_review = true`
- `review_notes` explicando la causa visual de la duda.

El sistema **prefiere revisión humana** antes que reinterpretación automática.

## Campos de revisión

### `requires_manual_review` (nivel página)

- `true`: la página completa requiere revisión humana.
- `false`: no se detectaron señales suficientes para forzar revisión manual de página.

Se complementa con `review_reasons` (array de strings) para explicar por qué la página se marcó.

### `requires_review` (nivel versículo)

- `true`: ese versículo requiere inspección humana puntual.
- `false`: no se marcó ese versículo para revisión.

Se complementa con `review_notes` (array de strings) para documentar el motivo concreto por versículo.

## Cómo interpretar `output/review/`

El archivo de `output/review/` es un resumen operativo para revisión humana. Incluye:

- `image`
- `requires_manual_review`
- `items`: lista de incidencias con `book`, `chapter`, `verse`, `reasons` y `text`.

Notas importantes:

- El generador de review recorre `sections[].verses[]`.
- Si dos elementos tienen el mismo `verse` pero distinto `chapter`, se tratan como incidencias distintas.
- Warnings generales de página se representan con `book/chapter/verse = null`.

Se agregan `items` cuando ocurre cualquiera de estos casos:

- existen `warnings` en la página;
- un versículo tiene `is_partial = true`;
- un versículo tiene `uncertain_words`;
- un versículo tiene `requires_review = true`;
- un versículo incluye `review_notes`;
- el auditor visual detecta sospechas;
- la auditoría visual no pudo completarse o respondió de forma inválida.


## Concentrado de revisión manual por rango

`review-summary` genera una **vista de trabajo** para revisión humana a partir de los archivos `output/review/*.review.json` que ya existen. Está pensado para usarse después de `extract-range`, cuando revisar decenas de archivos individuales resulta tedioso.

Este comando solo concentra datos existentes:

- no ejecuta extracción;
- no ejecuta auditoría visual;
- no llama a OpenAI;
- no consulta imágenes;
- no corrige texto;
- no infiere errores nuevos;
- no modifica los `review.json` originales.

### Comando

```bash
npm run review-summary -- <inicio> <fin>
```

Ejemplo:

```bash
npm run review-summary -- AI156_0018 AI156_0073
```

Los extremos aceptan identificadores con o sin extensión (`AI156_0018` o `AI156_0018.jpg`). El rango se expande con la misma convención numérica de `extract-range`, pero la entrada real del concentrado son únicamente archivos ya presentes en `output/review/`, por ejemplo `output/review/AI156_0033.review.json`.

### Salida

Crea `output/review-summary/` si no existe y genera dos archivos con la raíz del rango:

- `output/review-summary/AI156_0018__AI156_0073.review-summary.json`
- `output/review-summary/AI156_0018__AI156_0073.review-summary.md`

El JSON incluye `range`, `items` copiados desde los `review.json` existentes y `metadata` con conteos, archivos leídos y archivos faltantes. Si falta un `review.json` de una página del rango, se registra en `metadata.missing_review_files` y el proceso continúa.

El Markdown agrupa los items por imagen e imprime referencia disponible, razón, texto y archivo origen para facilitar la revisión manual. Si un dato no existe en el `review.json`, el concentrado lo deja como `null` o cadena vacía en vez de inventarlo.


## Revisión final post-pipeline (PR17)

`review-final` genera la vista oficial para validación humana antes de incorporar un libro a la base de datos de Lumen. A diferencia de `review-summary`, esta capa se ejecuta **después** de `continuity` y `build-document`, y por eso solo mira el documento final ya ensamblado en `output/document/`.

Diferencia entre capas de revisión:

- `review-summary` = observaciones tempranas de extracción y auditoría visual concentradas desde `output/review/`. Puede incluir ruido que luego desaparece cuando el pipeline reconstruye continuidades, une fragmentos, recompone palabras cortadas por guion o elimina marcadores editoriales.
- `review-final` = problemas que sobrevivieron al pipeline completo y siguen presentes en `output/document/`. Esta es la revisión humana oficial para aprobar el texto continuo.

Este comando es solo una vista consolidada:

- no reextrae páginas;
- no llama a OpenAI;
- no modifica `output/pages_json/`;
- no modifica `output/review/`;
- no modifica `output/continuity/`;
- no modifica `output/document/`;
- no corrige automáticamente el texto.

### Comando

```bash
npm run review-final -- <document-json>
```

Ejemplo:

```bash
npm run review-final -- output/document/AI156_0018__AI156_0073.json
```

### Entrada

La entrada es un documento ensamblado ya existente en `output/document/*.json`.

### Salida

Crea `output/review-final/` si no existe y genera dos archivos con la misma raíz documental:

- `output/review-final/AI156_0018__AI156_0073.review-final.json`
- `output/review-final/AI156_0018__AI156_0073.review-final.md`

El JSON contiene `document`, `requires_manual_review`, `items[]` y metadata con el total de items y fecha de generación. El Markdown imprime cada referencia pendiente con tipo, motivo, texto y fuente para que el trabajo humano se realice sobre una lista pequeña y accionable.

### Qué incluye

`review-final` revisa únicamente señales que siguen vivas en el documento ensamblado:

- `metadata.warnings`;
- `metadata.requires_manual_review`;
- continuidades contradictorias;
- continuidades no resueltas;
- versículos cuyo texto final conserve señales explícitas de revisión o incertidumbre;
- incertidumbres textuales derivadas y consolidadas desde `uncertain_words`, `requires_review` o `review_notes` que no sean exclusivamente editoriales;
- referencias pendientes que sobrevivieron al ensamblado (`book`, `chapter` o `verse` nulos).

Clasificaciones usadas en `items[].type`:

- `continuity_contradiction`;
- `continuity_unresolved`;
- `uncertain_word`;
- `chapter_transition_warning`;
- `structural_warning`;
- `manual_review_required`;
- `other`.

No se incluyen continuidades resueltas correctamente, fragmentos ya reconstruidos, marcadores editoriales ya eliminados, incertidumbres formadas solo por llamadas editoriales reconocibles, motivos editoriales residuales ni warnings históricos del extractor que no estén presentes en el documento final. Si varios motivos describen el mismo problema textual en la misma referencia, `review-final` los combina en un único item con `reason` consolidado.


## Constructor de continuidad documental entre páginas (PR10)

Después de extraer páginas individuales, puedes construir una capa derivada de continuidad entre páginas consecutivas **sin modificar** los JSON originales en `output/pages_json/`.

El constructor:

- lee JSON ya validados basados en `sections[].verses[]`;
- busca señales estructurales de continuidad entre pares consecutivos de páginas;
- detecta fragmentos de cierre (`continues_on_next_page` o `is_partial=true`) y fragmentos de apertura (`continues_from_previous_page` o `fragment_without_visible_number`);
- genera un archivo derivado en `output/continuity/` con `images[]` y `connections[]`;
- es conservador: si no hay señales claras no crea conexión;
- si hay señales parciales, crea conexión con `confidence="low"` y `requires_manual_review=true`.
- permite continuidad cuando el fragmento inicial de la página siguiente tiene `verse=null` si la señal estructural es clara;
- en esos casos hereda referencia documental (`book`, `chapter`, `verse`) desde el fragmento final anterior para la conexión derivada;
- normaliza `book` solo para comparación (case-insensitive, sin acentos), sin modificar los textos originales de salida.

### Comando

```bash
npm run continuity -- AI156_0018 AI156_0019
```

También acepta rutas completas a JSON:

```bash
npm run continuity -- output/pages_json/AI156_0018.json output/pages_json/AI156_0019.json
```

Y múltiples páginas consecutivas:

```bash
npm run continuity -- AI156_0018 AI156_0019 AI156_0020 AI156_0021
```

Después de `extract-range`, el uso recomendado es pasar directamente el resumen del rango para que se usen todas las páginas realmente procesadas y se ignoren las omitidas:

```bash
npm run continuity -- output/ranges/AI156_0018__AI156_0073.range.json
```

### Salida

Se crea `output/continuity/<primera>__<ultima>.json` con la forma:

- `images`: lista de imágenes procesadas en orden;
- `connections`: conexiones detectadas entre páginas consecutivas.

Cada conexión incluye:

- `from_image`, `to_image`;
- `book`, `chapter`, `verse`;
- `previous_fragment`, `next_fragment`;
- `resolved_text` (incluye unión de palabra cortada por guion cuando aplique);
- `confidence`, `requires_manual_review`, `notes`.

### Unión de palabras cortadas por guion

Si el fragmento anterior termina con guion (ej. `vivien-`) y el siguiente inicia con continuación (ej. `tes ...`), se resuelve como `vivientes ...`:

- se elimina el guion final del fragmento previo;
- se une directamente con la primera palabra del siguiente fragmento;
- se conserva intacto el resto del texto (sin modernizar ni corregir ortografía).


## Constructor de documento bíblico continuo (PR11)

`build-document` construye una **capa derivada y conservadora** de documento continuo a partir de extracción y continuidad, sin modificar fuentes originales.

Diferencias de capas:

- **Extracción** (`output/pages_json/`): fuente primaria, estructura base por `sections[]`.
- **Continuidad** (`output/continuity/`): capa secundaria de conexiones entre páginas consecutivas con `resolved_text`.
- **Documento** (`output/document/`): ensamblado final por `book -> chapter -> verse`, preservando texto original y trazabilidad.

Principios del ensamblado:

- prioridad estructural de `output/pages_json/`;
- uso de continuidad solo cuando hay conexión explícita válida;
- agrupa libros usando clave normalizada (case-insensitive, sin acentos y sin espacios redundantes) para evitar dividir el mismo libro en múltiples bloques;
- la normalización de `book` aplica solo a comparación/agrupación documental; no altera texto bíblico ni JSON fuente;
- el nombre de salida del libro se mantiene estable/canónico dentro del documento (primera forma válida o alias interno).
- las referencias editoriales de notas al pie no forman parte del texto bíblico principal; por eso `build-document` elimina de forma mecánica y conservadora superíndices/subíndices numéricos (`¹²³⁴⁵⁶⁷⁸⁹⁰`, `₀₁₂₃₄₅₆₇₈₉`) y llamadas simples (`*`, `†`, `‡`) solo en la capa derivada antes de escribir `output/document/`;
- los JSON fuente de `output/pages_json/` y `output/review/` permanecen intactos: la limpieza no reextrae páginas ni sobrescribe artefactos originales;
- si al quitar un marcador quedan dobles espacios en el texto derivado, se normalizan a un solo espacio sin modificar números normales (`0-9`), acentos, ortografía antigua, mayúsculas ni puntuación bíblica;
- sin reinterpretar, modernizar, corregir ortografía ni completar texto faltante;
- fragmentos sin continuidad válida permanecen explícitos y generan warnings.
- si pasas páginas/JSON, intenta cargar automáticamente archivos compatibles desde `output/continuity/`;
- si pasas archivos de continuidad explícitos, los aplica de forma prioritaria y también puede complementar con compatibles del conjunto procesado.

### Comando

```bash
npm run build-document -- <inputs>
```

Entradas válidas:

- identificadores de página (`AI156_0018`);
- rutas de JSON de páginas (`output/pages_json/AI156_0018.json`);
- archivos de continuidad (`output/continuity/AI156_0018__AI156_0020.json`);
- resumen de rango generado por `extract-range` (`output/ranges/AI156_0018__AI156_0073.range.json`).

Ejemplos:

```bash
npm run build-document -- AI156_0018 AI156_0019 AI156_0020
npm run build-document -- output/pages_json/AI156_0018.json output/pages_json/AI156_0019.json
npm run build-document -- output/continuity/AI156_0018__AI156_0020.json
npm run build-document -- output/ranges/AI156_0018__AI156_0073.range.json
```

Cuando recibe un `.range.json`, `build-document` usa solo `processed[]` con `status="extracted"` o `status="already_extracted"`, conserva ese orden, ignora `skipped[]` y carga continuidad compatible si existe.

### Salida

Se genera en `output/document/` un JSON con:

- `books[]` agrupado por libro/capítulo/versículo;
- versículos con `text` final y `sources[]` mínimas (`image`, `position`);
- `metadata` con:
  - `generated_from`;
  - `continuity_files`;
  - `warnings`;
  - `requires_manual_review`;
  - `editorial_markers_removed`, arreglo de auditoría con `image`, referencia bíblica, `markers`, `original_text` y `cleaned_text` para cada limpieza aplicada. Esta metadata registra qué se removió, pero una eliminación mecánica segura no marca `requires_manual_review` por sí sola.

Validaciones documentales incorporadas:

- duplicados de versículo;
- continuidad contradictoria;
- fragmentos parciales sin continuidad resuelta;
- continuidad aplicada con revisión pendiente (`confidence="low"` o `requires_manual_review=true`);
- alertas que requieren revisión manual.


## Exportación legible del documento bíblico continuo (PR12)

`export-document` genera una **vista legible para humanos** a partir de un documento continuo ya ensamblado en `output/document/`. Esta capa es derivada: no modifica `output/document/`, `output/pages_json/` ni `output/continuity/`.

Diferencias de capas:

- **Documento** (`output/document/`): JSON estructurado por `book -> chapter -> verse`, con metadata y trazabilidad mínima para procesamiento.
- **Exportación** (`output/export/`): representación de lectura en formatos simples, pensada para revisar el texto como un documento bíblico normal.

Principios de conservación textual:

- no reinterpreta texto;
- no corrige ortografía;
- no moderniza lenguaje;
- no altera puntuación, acentos, mayúsculas/minúsculas ni palabras antiguas;
- conserva los versículos parciales tal como quedaron en el documento continuo, sin inventar contenido;
- mantiene integradas las continuidades ya resueltas por la capa documental.

### Comando

```bash
npm run export-document -- <document-json>
```

Acepta rutas a documentos JSON, por ejemplo:

```bash
npm run export-document -- output/document/AI156_0018__AI156_0032.json
```

También puede recibir un nombre base compatible con `output/document/`:

```bash
npm run export-document -- AI156_0018__AI156_0032
```

### Salida

Crea `output/export/` si no existe y genera dos archivos con el mismo nombre base del documento:

- `output/export/<documento>.md`
- `output/export/<documento>.txt`

El Markdown usa encabezados de libro y capítulo, por ejemplo `# Génesis` y `## Capítulo 1`, seguido por versículos numerados. El TXT usa una forma simple con títulos en mayúsculas, por ejemplo `GÉNESIS` y `CAPÍTULO 1`.

Si `metadata.requires_manual_review=true` o existen warnings documentales, la exportación agrega una sección final de **Revisión pendiente**. Esta sección queda separada del cuerpo bíblico principal para no contaminar el texto exportado. También se agrega una sección breve de trazabilidad con páginas fuente, continuidad usada cuando exista y fecha de generación.

## Exportación PDF para validación documental (PR15)

`export-pdf` genera una **salida PDF de validación humana** a partir del mismo documento continuo usado por `export-document`. El PDF no es la base de datos de Lumen ni sustituye el JSON de `output/document/`: sirve para leer libros completos y comprobar visualmente que el pipeline produjo un documento legible, continuo y coherente.

Esta exportación es una capa derivada y conserva las mismas reglas documentales:

- no modifica `output/document/`, `output/pages_json/` ni `output/continuity/`;
- no reinterpreta texto;
- no corrige ortografía;
- no moderniza lenguaje;
- no altera acentos, puntuación, mayúsculas/minúsculas ni palabras antiguas;
- usa el texto ya ensamblado en el `document.json` existente.

### Comando

```bash
npm run export-pdf -- <document-json-or-basename>
```

Acepta rutas explícitas al documento JSON:

```bash
npm run export-pdf -- output/document/AI156_0018__AI156_0032.json
```

También acepta el basename documental compatible con `output/document/`:

```bash
npm run export-pdf -- AI156_0018__AI156_0032
```

### Salida

Crea `output/export/` si no existe y escribe un PDF con la misma raíz documental:

```text
output/export/AI156_0018__AI156_0032.pdf
```

El PDF presenta:

- título de libro;
- capítulos claramente separados;
- versículos numerados;
- saltos de página automáticos para lectura humana;
- sección final de **Revisión pendiente** si `metadata.requires_manual_review=true` o existen warnings;
- sección final de **Trazabilidad** con páginas fuente, continuidad usada cuando exista y fecha de generación.

Importante: el PDF es una herramienta de revisión visual. Las capas canónicas para procesamiento de Lumen siguen siendo el documento JSON continuo y sus fuentes derivadas.

## Limitaciones actuales

- No hace procesamiento masivo.
- No usa base de datos ni interfaz gráfica.
- No hace corrección bíblica avanzada ni comparación con otras Biblias.
- No devuelve bounding boxes ni coordenadas visuales.
