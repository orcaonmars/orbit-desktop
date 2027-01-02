Samples of every drawing Pagoda's prompt teaches.

```mermaid flow.mmd
flowchart LR
  A[Photo] --> B{Readable?}
  B -->|Yes| C[Table]
  B -->|No| D[Ask again]
```

```mermaid sequence.mmd
sequenceDiagram
  participant P as Phone
  participant D as PC
  P->>D: Pair
  D-->>P: Code matches
```

```mermaid class.mmd
classDiagram
  class Provider {
    +String name
    +send(text) Reply
  }
  Provider <|-- Local
  Provider <|-- Hosted
```

```mermaid state.mmd
stateDiagram-v2
  [*] --> Planned
  Planned --> Working: approve
  Working --> Review
  Review --> [*]
```

```mermaid mind.mmd
mindmap
  root((Field week))
    Tides
      Table
      Watch
    Samples
      Jars
```

```chart bars.json
{
  "title": "Visitors per day",
  "data": { "values": [{ "day": "Mon", "count": 28 }, { "day": "Tue", "count": 55 }, { "day": "Wed", "count": 43 }] },
  "mark": "bar",
  "encoding": {
    "x": { "field": "day", "type": "ordinal", "sort": null, "title": "Day" },
    "y": { "field": "count", "type": "quantitative", "title": "Visitors" }
  }
}
```

```chart lines.json
{
  "data": { "values": [
    { "hour": 6, "height": 0.4, "pool": "North" }, { "hour": 9, "height": 1.2, "pool": "North" }, { "hour": 12, "height": 2.1, "pool": "North" },
    { "hour": 6, "height": 0.6, "pool": "South" }, { "hour": 9, "height": 1.7, "pool": "South" }, { "hour": 12, "height": 2.6, "pool": "South" }
  ] },
  "mark": { "type": "line", "point": true },
  "encoding": {
    "x": { "field": "hour", "type": "quantitative", "title": "Hour" },
    "y": { "field": "height", "type": "quantitative", "title": "Height (m)" },
    "color": { "field": "pool", "type": "nominal", "title": "Pool" }
  }
}
```
