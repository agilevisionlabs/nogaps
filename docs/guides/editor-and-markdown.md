---
title: Editor and Markdown
parent: User Guides
nav_order: 3
description: Write rich documents with 11 slash commands, internal page links, image uploads and layout controls, 16 code block languages, Mermaid diagrams, and interactive tables.
---

[User Documentation](../index.md) · Previous: [Spaces and Navigation](./spaces-and-navigation.md) · Next: [Collaboration and Comments](./collaboration-and-comments.md)

# Editor and Markdown

NoGaps uses a Markdown-first WYSIWYG editor built on CommonMark and GitHub Flavored Markdown (GFM). You can type standard Markdown shortcuts directly or use slash commands, inline pickers, and hover menus.

## Slash Commands (`/`)

Type `/` followed by a command name or alias to insert blocks quickly. NoGaps includes **11 slash commands**:

| Command             | Description                                       | Search Aliases                        |
| ------------------- | ------------------------------------------------- | ------------------------------------- |
| **Image**           | Upload from your device                           | `photo`, `picture`, `upload`          |
| **Link to Page**    | Insert a link to another page                     | `link`, `mention`, `ref`, `reference` |
| **Heading 2**       | Large section heading                             | `heading`, `title`                    |
| **Heading 3**       | Medium section heading                            | `subheading`                          |
| **Bullet List**     | Create a bulleted list                            | `list`, `bullets`, `unordered`        |
| **Numbered List**   | Create an ordered list                            | `ordered`, `numbers`                  |
| **Quote**           | Highlight quoted text                             | `blockquote`, `callout`               |
| **Code Block**      | Insert a fenced code block                        | `code`, `snippet`                     |
| **Divider**         | Separate sections with a rule                     | `hr`, `rule`, `line`                  |
| **Table**           | Insert a 3x3 table                                | `grid`, `rows`, `columns`             |
| **Mermaid Diagram** | Insert a mermaid diagram (toggle source/rendered) | `diagram`, `chart`, `flow`, `graph`   |

## Internal Page Links (`[[`)

Link directly to other pages in your workspace without copying URLs:

1. Type **`[[`** anywhere outside a code block or inline code span (or run the **Link to Page** slash command).
2. Search for the target page in the page link picker.
3. Select the page to insert a portable internal link.

## Images and Attachment Uploads

### Upload Limits and Supported Formats

- **Maximum file size:** **25 MiB** per uploaded file.
- **Inline images:** `PNG`, `JPEG`, `GIF`, and `WebP` images render directly inside the page.
- **Blocked active formats:** Active web formats such as `.html`, `.htm`, `.xhtml`, `.svg`, `.svgz`, `.js`, `.mjs`, `.cjs`, `.xml`, `.xsl`, and `.xslt` are blocked for security.

Use the **Image** slash command (`/image`) to upload an image from your device.

### Resize and Align Images

Click any image in the editor to open the floating image toolbar:

- **Size:** Choose **`Small`**, **`Medium`**, or **`Large`**.
- **Alignment:** Choose **`Left`**, **`Center`**, or **`Right`**.

## Code Blocks and Mermaid Diagrams

### Supported Code Languages

Insert a code block with `/code-block` (or triple backticks) and use the language selector in the top toolbar to pick from **16 built-in language options**:

1. `Plain text`
2. `TypeScript`
3. `JavaScript`
4. `TSX`
5. `JSX`
6. `Python`
7. `Bash`
8. `JSON`
9. `YAML`
10. `SQL`
11. `HTML`
12. `CSS`
13. `Markdown`
14. `Go`
15. `Rust`
16. `Mermaid`

### Mermaid Diagrams

Insert a diagram with `/mermaid` or switch any code block's language to **Mermaid**:

- Select **View source** to edit the Mermaid syntax and **Render** to preview the rendered SVG diagram.
- Rendered diagrams automatically follow your system light or dark color scheme.
- Open the `⋯` menu on the Mermaid toolbar and select **Remove block** to delete the diagram block.

## Interactive Tables

Insert a 3x3 table using `/table`. While editing a table, hover over cells and borders to reveal interactive controls:

- **Quick add handles (`+`):** Hover near a column border and click **`+`** (**Add column**) or hover near a row border and click **`+`** (**Add row**).
- **Row options (`⋯` handle on the left):**
  - **Insert row above**
  - **Insert row below**
  - **Delete row**
- **Column options (`⋯` handle at the top):**
  - **Insert column left**
  - **Insert column right**
  - **Delete column**

---

[Back to User Documentation](../index.md) · Previous: [Spaces and Navigation](./spaces-and-navigation.md) · Next: [Collaboration and Comments](./collaboration-and-comments.md)
