const vscode = require("vscode");

const PLACEHOLDERS_ACTIVE = "smartDocstrings.placeholdersActive";

function activate(context) {
  console.log("[SmartDocstrings] Extension activated!");

  let session = null;

  async function setPlaceholdersActive(value) {
    await vscode.commands.executeCommand(
      "setContext",
      PLACEHOLDERS_ACTIVE,
      value,
    );
  }

  const functionSections = ["Description", "Parameters", "Returns", "Raises"];

  const classSections = [
    "Description",
    "Attributes",
    "Constructors",
    "Methods",
    "private Methods",
  ];

  function getSectionRange(editor, sectionIndex) {
    const document = editor.document;

    const sections =
      session.type === "function" ? functionSections : classSections;

    const heading = sections[sectionIndex];
    const startLine = session.startLine;

    // Find a heading followed by a dashed underline.
    function findHeading(name, fromLine) {
      for (let i = fromLine; i < document.lineCount - 1; i++) {
        if (
          document.lineAt(i).text.trim() === name &&
          /^-+$/.test(document.lineAt(i + 1).text.trim())
        ) {
          return i;
        }
      }

      return -1;
    }

    const headingLine = findHeading(heading, startLine);

    if (headingLine === -1) {
      console.log("[SmartDocstrings] Heading not found:", heading);
      return null;
    }

    // The section content begins immediately after its underline.
    const contentStart = headingLine + 2;

    let boundaryLine = -1;

    // Find the next section heading.
    if (sectionIndex + 1 < sections.length) {
      boundaryLine = findHeading(sections[sectionIndex + 1], contentStart);
    } else {
      // The final section ends at the closing triple quotes.
      for (let i = contentStart; i < document.lineCount; i++) {
        if (document.lineAt(i).text.trim() === '"""') {
          boundaryLine = i;
          break;
        }
      }
    }

    // Never allow a selection to extend to the end of the Python file.
    if (boundaryLine === -1) {
      console.log("[SmartDocstrings] Section boundary not found:", heading);
      return null;
    }

    // Exclude blank separator lines at the end of the section.
    while (
      boundaryLine > contentStart &&
      document.lineAt(boundaryLine - 1).text.trim() === ""
    ) {
      boundaryLine--;
    }

    const indent = document.lineAt(contentStart).text.match(/^\s*/)[0].length;

    let lastContentLine = boundaryLine - 1;

    while (
      lastContentLine >= contentStart &&
      document.lineAt(lastContentLine).text.trim() === ""
    ) {
      lastContentLine--;
    }

    const start = new vscode.Position(contentStart, indent);

    const end =
      lastContentLine < contentStart
        ? start
        : new vscode.Position(
            lastContentLine,
            document.lineAt(lastContentLine).text.length,
          );

    return new vscode.Range(start, end);
  }

  async function navigatePlaceholder(direction) {
    const editor = vscode.window.activeTextEditor;

    if (!session || !editor || editor.document.uri.toString() !== session.uri) {
      session = null;
      await setPlaceholdersActive(false);
      return;
    }

    const nextIndex = session.current + direction;

    if (nextIndex < 0 || nextIndex >= session.total) {
      if (direction === 1 && session.current === session.total - 1) {
        session = null;
        await setPlaceholdersActive(false);
      }
      return;
    }

    const range = getSectionRange(editor, nextIndex);

    if (!range) return;

    editor.selection = new vscode.Selection(range.start, range.end);

    session.current = nextIndex;

    await setPlaceholdersActive(true);
  }

  const tabCommand = vscode.commands.registerCommand(
    "smartDocstrings.nextPlaceholder",
    () => navigatePlaceholder(1),
  );

  const previousCommand = vscode.commands.registerCommand(
    "smartDocstrings.previousPlaceholder",
    () => navigatePlaceholder(-1),
  );

  context.subscriptions.push(tabCommand, previousCommand);

  // Detect triple double quotes.
  const typeCommand = vscode.commands.registerCommand("type", async (args) => {
    const editor = vscode.window.activeTextEditor;

    if (
      !editor ||
      editor.document.languageId !== "python" ||
      args.text !== '"'
    ) {
      return vscode.commands.executeCommand("default:type", args);
    }

    const document = editor.document;

    await vscode.commands.executeCommand("default:type", args);

    const activeEditor = vscode.window.activeTextEditor;

    if (
      !activeEditor ||
      activeEditor.document.uri.toString() !== document.uri.toString()
    )
      return;

    const position = activeEditor.selection.active;

    if (!activeEditor.selection.isEmpty) return;

    const line = document.lineAt(position.line).text;

    if (
      position.character < 3 ||
      line.slice(position.character - 3, position.character) !== '"""' ||
      line.slice(position.character, position.character + 3) === '"""'
    )
      return;

    console.log("[SmartDocstrings] Triple quotes detected!");

    const currentIndent = line.match(/^\s*/)[0].length;
    let scope = null;

    for (let i = position.line - 1; i >= 0; i--) {
      const previousLine = document.lineAt(i).text;
      const trimmed = previousLine.trim();

      if (!trimmed || trimmed.startsWith("#")) continue;

      const indent = previousLine.match(/^\s*/)[0].length;

      if (indent >= currentIndent) continue;

      if (/^(async\s+)?def\s+\w+/.test(trimmed)) {
        scope = "function";
        break;
      }

      if (/^class\s+\w+/.test(trimmed)) {
        scope = "class";
        break;
      }
    }

    console.log("[SmartDocstrings] Scope:", scope);

    if (!scope) return;

    const functionTemplate = [
      "",
      "Description",
      "----------",
      "__desc__",
      "",
      "Parameters",
      "----------",
      "__params__",
      "",
      "Returns",
      "-------",
      "__returns__",
      "",
      "Raises",
      "------",
      "__raises__",
      '"""',
    ];

    const classTemplate = [
      "",
      "Description",
      "-----------",
      "__desc__",
      "",
      "Attributes",
      "----------",
      "__attrs__",
      "",
      "Constructors",
      "------------",
      "__init__",
      "",
      "Methods",
      "-------",
      "__methods__",
      "",
      "private Methods",
      "----------------",
      "__private_methods__",
      '"""',
    ];

    const body = scope === "function" ? functionTemplate : classTemplate;

    const total = scope === "function" ? 4 : 5;
    const indent = " ".repeat(currentIndent);

    const text = body
      .map((line) => (line === "" ? "" : indent + line))
      .join("\n");

    const start = new vscode.Position(position.line, position.character - 3);

    setTimeout(async () => {
      const currentEditor = vscode.window.activeTextEditor;

      if (
        !currentEditor ||
        currentEditor.document.uri.toString() !== document.uri.toString()
      )
        return;

      const currentDocument = currentEditor.document;
      const lineText = currentDocument.lineAt(position.line).text;
      const afterOpening = lineText.slice(position.character);

      const end = afterOpening.startsWith('"""')
        ? new vscode.Position(position.line, position.character + 3)
        : position;

      const edit = new vscode.WorkspaceEdit();

      edit.replace(
        currentDocument.uri,
        new vscode.Range(start, end),
        '"""' + text,
      );

      const success = await vscode.workspace.applyEdit(edit);

      console.log("[SmartDocstrings] REPLACEMENT RESULT:", success);

      if (!success) return;

      session = {
        uri: currentDocument.uri.toString(),
        current: 0,
        total,
        startLine: start.line,
        type: scope,
      };

      const firstRange = getSectionRange(currentEditor, 0);

      if (!firstRange) {
        session = null;
        return;
      }

      currentEditor.selection = new vscode.Selection(
        firstRange.start,
        firstRange.end,
      );

      await setPlaceholdersActive(true);
    }, 50);
  });

  context.subscriptions.push(typeCommand);
}

function deactivate() {
  vscode.commands.executeCommand(
    "setContext",
    "smartDocstrings.placeholdersActive",
    false,
  );
}

module.exports = { activate, deactivate };
