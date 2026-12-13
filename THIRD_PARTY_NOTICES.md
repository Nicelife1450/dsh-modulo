# Third-party notices

These notices cover the third-party packages bundled into `dist/client.js` and its source map. The [MIT license for modulo](LICENSE) covers this project's own code.

## ELK layout engine

[elkjs 0.11.1](https://github.com/kieler/elkjs/tree/0.11.1) provides the diagram layout. The client bundles and minifies `lib/elk.bundled.js` from the [published package](https://registry.npmjs.org/elkjs/-/elkjs-0.11.1.tgz). The linked repository contains the corresponding source and build instructions.

- Copyright (c) 2017 Kiel University and others.
- Copyright (c) 2021 Kiel University and others.

elkjs is distributed under the [Eclipse Public License 2.0](https://www.eclipse.org/legal/epl-2.0/). The build includes the full license at the start of `dist/client.js`.

## MIT-licensed components

- `@deepseek-ai/dsh-util-workspace-path` 0.2.2-rc.5 — Copyright (c) 2026 DeepSeek
- `zod` 4.6.6 — Copyright (c) 2025 Colin McDonnell

The following MIT license applies to both components.

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
