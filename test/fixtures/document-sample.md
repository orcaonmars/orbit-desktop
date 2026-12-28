## What was measured

Four pools were visited over ten days. The **water** was read at *noon*, with `pool.read()` and a [public guide](https://example.com/guide).
Older numbers were ~~guessed~~ left out.[^1] The mean is $\bar{x} = \frac{1}{n}\sum_{i=1}^{n} x_i$ for each pool.

$$
\int_0^1 x^2\,dx = \frac{1}{3} \qquad \begin{pmatrix} a & b \\ c & d \end{pmatrix}
$$

A formula that Word has no equation for: $\utilde{abc} + \cancel{x}$.

### 中文说明

潮池的水温在正午测量。数据保存在本机，不会上传。公式 $E = mc^2$ 也能显示。

## Steps

1. Pack the jars.
   - Two for each pool
   - One spare
     1. Label it
2. Read the water.

   Wait a minute before writing it down.
3. Write it down.

- [x] Pool A
- [ ] Pool B

> Never turn your back on the sea.
>
> - Watch the tide table

```python
def mean(values):
    # 平均值
    return sum(values) / len(values)
```

## How it went

```mermaid
flowchart LR
  A[Photo] --> B{Readable?}
  B -->|Yes| C[Table]
  B -->|No| D[Ask again]
```

```mermaid
sequenceDiagram
  Phone->>PC: 配对
  PC-->>Phone: Code matches
```

```chart
{"mark":"bar","data":{"values":[{"day":"Mon","visitors":28},{"day":"Tue","visitors":55},{"day":"Wed","visitors":43}]},"encoding":{"x":{"field":"day","type":"nominal","title":"Day"},"y":{"field":"visitors","type":"quantitative","title":"Visitors"}}}
```

```mermaid
flowchart LR
  A[This one is broken --> B
```

## Every reading

| No. | Pool | Water | Sky |
| ---: | --- | :---: | --- |
| 1 | Pool B | 8.3 °C | Clear |
| 2 | Pool C | 8.7 °C | Clear |
| 3 | Pool D | 9.1 °C | Cloudy, with a<br>second line |
| 4 | Pool A | 9.4 °C | Clear |
| 5 | Pool B | 9.8 °C | Clear |
| 6 | Pool C | 10.1 °C | Cloudy, with a<br>second line |
| 7 | Pool D | 10.4 °C | Clear |
| 8 | Pool A | 10.8 °C | Clear |
| 9 | Pool B | 11.2 °C | Cloudy, with a<br>second line |
| 10 | Pool C | 11.5 °C | Clear |
| 11 | Pool D | 11.8 °C | Clear |
| 12 | Pool A | 12.2 °C | Cloudy, with a<br>second line |
| 13 | Pool B | 12.6 °C | Clear |
| 14 | Pool C | 12.9 °C | Clear |
| 15 | Pool D | 13.2 °C | Cloudy, with a<br>second line |
| 16 | Pool A | 13.6 °C | Clear |
| 17 | Pool B | 13.9 °C | Clear |
| 18 | Pool C | 14.3 °C | Cloudy, with a<br>second line |
| 19 | Pool D | 14.6 °C | Clear |
| 20 | Pool A | 15.0 °C | Clear |
| 21 | Pool B | 15.3 °C | Cloudy, with a<br>second line |
| 22 | Pool C | 15.7 °C | Clear |
| 23 | Pool D | 16.0 °C | Clear |
| 24 | Pool A | 16.4 °C | Cloudy, with a<br>second line |
| 25 | Pool B | 16.8 °C | Clear |
| 26 | Pool C | 17.1 °C | Clear |
| 27 | Pool D | 17.4 °C | Cloudy, with a<br>second line |
| 28 | Pool A | 17.8 °C | Clear |
| 29 | Pool B | 18.1 °C | Clear |
| 30 | Pool C | 18.5 °C | Cloudy, with a<br>second line |
| 31 | Pool D | 18.9 °C | Clear |
| 32 | Pool A | 19.2 °C | Clear |
| 33 | Pool B | 19.5 °C | Cloudy, with a<br>second line |
| 34 | Pool C | 19.9 °C | Clear |
| 35 | Pool D | 20.2 °C | Clear |
| 36 | Pool A | 20.6 °C | Cloudy, with a<br>second line |
| 37 | Pool B | 20.9 °C | Clear |
| 38 | Pool C | 21.3 °C | Clear |
| 39 | Pool D | 21.6 °C | Cloudy, with a<br>second line |
| 40 | Pool A | 22.0 °C | Clear |

---

![A pool at low tide](https://example.com/pool.jpg)

<script>document.title = 'changed'</script>

[^1]: They were never **written** down.
