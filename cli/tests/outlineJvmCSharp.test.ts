import type { OutlineSymbol } from "@dirpeek/shared";
import { afterEach, describe, expect, it } from "vitest";
import { ONE, ZERO } from "../src/constants.js";
import { createWorkspaceFence } from "../src/security/workspaceFence.js";
import { executeOutlineTool, extractOutlineSymbols } from "../src/tools/outline/index.js";
import { executeReadLinesTool } from "../src/tools/readLines.js";
import {
  createTempWorkspace,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const TWO = 2;
const THREE = 3;
const FOUR = 4;
const FIVE = 5;
const SIX = 6;
const SEVEN = 7;
const EIGHT = 8;
const NINE = 9;
const TEN = 10;
const ELEVEN = 11;
const TWELVE = 12;
const THIRTEEN = 13;
const FOURTEEN = 14;
const FIFTEEN = 15;
const SIXTEEN = 16;
const SEVENTEEN = 17;
const EIGHTEEN = 18;
const NINETEEN = 19;
const TWENTY = 20;
const TWENTY_ONE = 21;
const TWENTY_TWO = 22;
const TWENTY_THREE = 23;
const TWENTY_FIVE = 25;
const TWENTY_SIX = 26;
const TWENTY_SEVEN = 27;
const TWENTY_EIGHT = 28;
const TWENTY_NINE = 29;
const THIRTY = 30;
const THIRTY_ONE = 31;
const THIRTY_TWO = 32;
const THIRTY_THREE = 33;
const THIRTY_FOUR = 34;
const THIRTY_FIVE = 35;
const THIRTY_SIX = 36;
const THIRTY_SEVEN = 37;
const THIRTY_EIGHT = 38;
const THIRTY_NINE = 39;
const FORTY = 40;
const FORTY_TWO = 42;
const FORTY_THREE = 43;
const FORTY_FOUR = 44;
const FORTY_FIVE = 45;
const FORTY_SIX = 46;
const FORTY_SEVEN = 47;
const FORTY_EIGHT = 48;
const FORTY_NINE = 49;
const FIFTY_ONE = 51;
const FIFTY_TWO = 52;
const FIFTY_THREE = 53;
const FIFTY_FOUR = 54;
const FIFTY_SIX = 56;
const FIFTY_SEVEN = 57;
const FIFTY_EIGHT = 58;
const FIFTY_NINE = 59;
const SIXTY = 60;
const SIXTY_ONE = 61;

const workspaces: TempWorkspace[] = [];

afterEach(async () => {
  while (workspaces.length > ZERO) {
    const ws = workspaces.pop();
    if (ws !== undefined) {
      await ws.cleanup();
    }
  }
});

async function makeWorkspace(): Promise<TempWorkspace> {
  const ws = await createTempWorkspace("dirpeek-jvm-cs-");
  workspaces.push(ws);
  return ws;
}

function findSymbol(
  symbols: readonly OutlineSymbol[],
  name: string,
  kind?: OutlineSymbol["kind"],
  parent?: string,
): OutlineSymbol | undefined {
  return symbols.find(
    (sym) =>
      sym.name === name &&
      (kind === undefined || sym.kind === kind) &&
      (parent === undefined || sym.parent === parent),
  );
}

describe("Kotlin, Java, and C# outline support", () => {
  it("extracts Kotlin types, scopes, companions, modifiers, annotations, receivers, backticks, single-expression functions, and imports", async () => {
    const ws = await makeWorkspace();
    const ktSecret = "KOTLIN_SECRET_BODY_VALUE";
    const content = [
      "package app.core",
      "import kotlin.math.max",
      "import java.time.Instant as ClockInstant",
      "import kotlinx.coroutines.*",
      "/* outer /* nested fun ignoredNested() {} */ still comment */",
      "// fun ignoredLine() {}",
      'val rawTemplate = """',
      "class FakeRawClass {",
      "  fun fakeRawFun() {}",
      '}"""',
      "public typealias UserCallback = (String) -> Unit",
      "fun interface Validator<T> {",
      "    fun isValid(value: T): Boolean",
      "}",
      "sealed interface UiState {",
      "    data object Loading : UiState",
      "    data class Ready(val label: String) : UiState",
      "}",
      "enum class Priority {",
      "    LOW, HIGH;",
      "    fun isUrgent(): Boolean = this == HIGH",
      "}",
      "annotation class Route(val path: String)",
      "value class Token(val raw: String)",
      "abstract class BaseService {",
      "    abstract fun init()",
      "}",
      "open class UserService : BaseService() {",
      "    inner class Session {",
      "        override fun toString(): String = \"session\"",
      "    }",
      "    @Composable",
      "    suspend fun loadUser(",
      "        id: String,",
      "        retries: Int = 3,",
      "    ): String {",
      `        val secret = "${ktSecret}"`,
      "        return id + secret",
      "    }",
      `    fun doubleValue(x: Int): Int = x * 2 + "${ktSecret}".length`,
      "    @Deprecated(\"old\", ReplaceWith(\"loadUser(id)\")) override fun init() {",
      `        val s = "${ktSecret}"`,
      "    }",
      "    companion object {",
      `        fun create(): UserService = UserService() // ${ktSecret}`,
      "    }",
      "}",
      "class AdminService {",
      "    companion object {",
      "        fun create(): AdminService {",
      "            return AdminService()",
      "        }",
      "    }",
      "}",
      "object Registry {",
      "    @JvmStatic fun count(): Int = 1",
      "}",
      "inline fun <reified T : Comparable<T>> List<T>.secondOrNull(): T? {",
      "    return if (size > 1) this[1] else null",
      "}",
      "fun `returns true when a = b (fast)`(): Boolean {",
      "    return true",
      "}",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "src/App.kt", content);

    const fence = await createWorkspaceFence(ws.root);
    const result = await executeOutlineTool(fence, { subpath: "src/App.kt", includeImports: true });
    expect(result.fileCount).toBe(ONE);
    expect(result.skippedFiles).toBe(ZERO);
    expect(result.outline).toContain("=== src/App.kt [kotlin] ===");
    expect(result.outline).toContain(
      "imports: kotlin.math.max, java.time.Instant, kotlinx.coroutines.*",
    );
    expect(JSON.stringify(result)).not.toContain(ktSecret);

    const symbols = extractOutlineSymbols(content, "kotlin");
    expect(findSymbol(symbols, "ignoredNested")).toBeUndefined();
    expect(findSymbol(symbols, "ignoredLine")).toBeUndefined();
    expect(findSymbol(symbols, "FakeRawClass")).toBeUndefined();
    expect(findSymbol(symbols, "fakeRawFun")).toBeUndefined();

    expect(findSymbol(symbols, "UserCallback", "type")?.line).toBe(ELEVEN);
    expect(findSymbol(symbols, "Validator", "interface")).toMatchObject({
      line: TWELVE,
      endLine: FOURTEEN,
    });
    expect(findSymbol(symbols, "isValid", "method", "Validator")?.line).toBe(THIRTEEN);
    expect(findSymbol(symbols, "UiState", "interface")).toMatchObject({
      line: FIFTEEN,
      endLine: EIGHTEEN,
    });
    expect(findSymbol(symbols, "Loading", "class", "UiState")?.line).toBe(SIXTEEN);
    expect(findSymbol(symbols, "Ready", "class", "UiState")?.line).toBe(SEVENTEEN);
    expect(findSymbol(symbols, "Priority", "enum")).toMatchObject({
      line: NINETEEN,
      endLine: TWENTY_TWO,
    });
    expect(findSymbol(symbols, "isUrgent", "method", "Priority")?.signature).toBe(
      "fun isUrgent(): Boolean",
    );
    expect(findSymbol(symbols, "Route", "class")?.line).toBe(TWENTY_THREE);
    expect(findSymbol(symbols, "Token", "class")?.line).toBe(TWENTY_FIVE - ONE);
    expect(findSymbol(symbols, "BaseService", "class")).toMatchObject({
      line: TWENTY_FIVE,
      endLine: TWENTY_SEVEN,
    });
    expect(findSymbol(symbols, "init", "method", "BaseService")?.line).toBe(TWENTY_SIX);
    expect(findSymbol(symbols, "UserService", "class")).toMatchObject({
      line: TWENTY_EIGHT,
      endLine: FORTY_SEVEN,
    });
    expect(findSymbol(symbols, "Session", "class", "UserService")).toMatchObject({
      line: TWENTY_NINE,
      endLine: THIRTY_ONE,
    });
    expect(findSymbol(symbols, "toString", "method", "Session")?.line).toBe(THIRTY);
    expect(findSymbol(symbols, "loadUser", "method", "UserService")).toMatchObject({
      line: THIRTY_THREE,
      endLine: THIRTY_NINE,
      signature: "suspend fun loadUser(id: String, retries: Int = 3): String",
    });
    const doubleVal = findSymbol(symbols, "doubleValue", "method", "UserService");
    expect(doubleVal?.line).toBe(FORTY);
    expect(doubleVal?.signature).toBe("fun doubleValue(x: Int): Int");
    expect(findSymbol(symbols, "init", "method", "UserService")).toMatchObject({
      line: FORTY_TWO - ONE,
      endLine: FORTY_THREE,
    });
    expect(findSymbol(symbols, "Companion", "class", "UserService")).toMatchObject({
      line: FORTY_FOUR,
      endLine: FORTY_SIX,
    });
    expect(findSymbol(symbols, "create", "method", "UserService.Companion")).toMatchObject({
      line: FORTY_FIVE,
      signature: "fun create(): UserService",
    });
    expect(findSymbol(symbols, "create", "method", "AdminService.Companion")).toMatchObject({
      line: FIFTY_ONE - ONE,
      endLine: FIFTY_TWO,
    });
    expect(findSymbol(symbols, "Registry", "class")).toMatchObject({
      line: FIFTY_SIX - ONE,
      endLine: FIFTY_SEVEN,
    });
    expect(findSymbol(symbols, "count", "method", "Registry")?.line).toBe(FIFTY_SIX);
    expect(findSymbol(symbols, "secondOrNull", "function", "List")).toMatchObject({
      line: FIFTY_EIGHT,
      endLine: SIXTY,
    });
    expect(findSymbol(symbols, "returns true when a = b (fast)", "function")).toMatchObject({
      line: SIXTY_ONE,
      endLine: SIXTY_ONE + TWO,
    });
    expect(result.outline).toContain(
      "method fun UserService.Companion.create(): UserService",
    );
  });

  it("supports Kotlin .kts script files and read_lines symbol lookup", async () => {
    const ws = await makeWorkspace();
    const script = [
      "import java.io.File",
      "fun buildTask(name: String): String {",
      "    return name.trim()",
      "}",
      "class Helper {",
      "    fun `runs task`(): Boolean {",
      "        return true",
      "    }",
      "}",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "build.gradle.kts", script);

    const fence = await createWorkspaceFence(ws.root);
    const outlined = await executeOutlineTool(fence, {
      subpath: "build.gradle.kts",
      includeImports: true,
    });
    expect(outlined.outline).toContain("=== build.gradle.kts [kotlin] ===");
    expect(outlined.outline).toContain("imports: java.io.File");

    const read = await executeReadLinesTool(fence, {
      lineNumbers: false,
      items: [
        { path: "build.gradle.kts", symbol: "buildTask" },
        { path: "build.gradle.kts", symbol: "Helper.runs task" },
      ],
    });
    expect(read.items[ZERO]?.content).toBe("fun buildTask(name: String): String {\n    return name.trim()\n}");
    expect(read.items[ONE]?.content).toBe("    fun `runs task`(): Boolean {\n        return true\n    }");
  });

  it("extracts Java types, nested types, records, annotations, methods, constructors, text blocks, and imports", async () => {
    const ws = await makeWorkspace();
    const javaSecret = "JAVA_SECRET_BODY_VALUE";
    const content = [
      "package com.example;",
      "import java.util.List;",
      "import static java.lang.Math.*;",
      "// import fake.CommentImport;",
      "public @interface Endpoint {",
      '    String value() default "";',
      "}",
      "public interface Repository<T> {",
      "    T findById(String id);",
      "    default boolean exists(String id) {",
      "        return findById(id) != null;",
      "    }",
      "}",
      "public enum Mode {",
      "    FAST(1),",
      "    SAFE(2);",
      "    private final int rank;",
      "    Mode(int rank) {",
      "        this.rank = rank;",
      "    }",
      "    public int rank() {",
      "        return rank;",
      "    }",
      "}",
      "public record Point(int x, int y) {",
      "    public int sum() {",
      "        return x + y;",
      "    }",
      "}",
      "@SuppressWarnings({\"unchecked\", \"rawtypes\"})",
      "public sealed class Service permits SpecialService {",
      '    private static final String DOC = """',
      '        public class FakeTextBlockClass {',
      '            void fakeMethod() { String s = "\\""" "; }',
      '        }',
      '        """;',
      "    private final List<String> items = new java.util.ArrayList<>();",
      "    public Service(String name) {",
      `        String hidden = "${javaSecret}";`,
      "        if (name != null) {",
      "            synchronized (this) {",
      "                for (int i = 0; i < 1; i++) {",
      "                    while (false) {}",
      "                }",
      "            }",
      "        }",
      "    }",
      "    @Override",
      "    public <T extends Comparable<T>> List<T> search(",
      "        String query,",
      "        int limit",
      "    ) throws java.io.IOException {",
      `        String hidden = "${javaSecret}";`,
      "        try {",
      "            switch (limit) { default: break; }",
      "        } catch (RuntimeException ex) {",
      "            throw ex;",
      "        }",
      "        assert limit >= 0;",
      "        return List.of();",
      "    }",
      "    public static class Nested {",
      "        synchronized void tick() {",
      "            return;",
      "        }",
      "    }",
      "}",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "src/Service.java", content);

    const fence = await createWorkspaceFence(ws.root);
    const result = await executeOutlineTool(fence, { subpath: "src/Service.java", includeImports: true });
    expect(result.fileCount).toBe(ONE);
    expect(result.outline).toContain("=== src/Service.java [java] ===");
    expect(result.outline).toContain("imports: java.util.List, java.lang.Math.*");
    expect(result.outline).not.toContain("fake.CommentImport");
    expect(JSON.stringify(result)).not.toContain(javaSecret);

    const symbols = extractOutlineSymbols(content, "java");
    expect(findSymbol(symbols, "FakeTextBlockClass")).toBeUndefined();
    expect(findSymbol(symbols, "fakeMethod")).toBeUndefined();
    expect(findSymbol(symbols, "FAST")).toBeUndefined();
    expect(findSymbol(symbols, "SAFE")).toBeUndefined();
    expect(findSymbol(symbols, "items")).toBeUndefined();
    expect(findSymbol(symbols, "if")).toBeUndefined();
    expect(findSymbol(symbols, "for")).toBeUndefined();
    expect(findSymbol(symbols, "while")).toBeUndefined();
    expect(findSymbol(symbols, "switch")).toBeUndefined();
    expect(findSymbol(symbols, "catch")).toBeUndefined();
    expect(findSymbol(symbols, "synchronized")).toBeUndefined();
    expect(findSymbol(symbols, "try")).toBeUndefined();
    expect(findSymbol(symbols, "return")).toBeUndefined();
    expect(findSymbol(symbols, "throw")).toBeUndefined();
    expect(findSymbol(symbols, "assert")).toBeUndefined();

    expect(findSymbol(symbols, "Endpoint", "interface")).toMatchObject({ line: FIVE, endLine: SEVEN });
    expect(findSymbol(symbols, "value", "method", "Endpoint")?.line).toBe(SIX);
    expect(findSymbol(symbols, "Repository", "interface")).toMatchObject({ line: EIGHT, endLine: THIRTEEN });
    expect(findSymbol(symbols, "findById", "method", "Repository")?.line).toBe(NINE);
    expect(findSymbol(symbols, "exists", "method", "Repository")).toMatchObject({ line: TEN, endLine: TWELVE });
    expect(findSymbol(symbols, "Mode", "enum")).toMatchObject({ line: FOURTEEN, endLine: TWENTY_FIVE - ONE });
    expect(findSymbol(symbols, "Mode", "method", "Mode")).toMatchObject({ line: EIGHTEEN, endLine: TWENTY });
    expect(findSymbol(symbols, "rank", "method", "Mode")).toMatchObject({ line: TWENTY_ONE, endLine: TWENTY_THREE });
    expect(findSymbol(symbols, "Point", "class")).toMatchObject({ line: TWENTY_FIVE, endLine: TWENTY_NINE });
    expect(findSymbol(symbols, "sum", "method", "Point")).toMatchObject({ line: TWENTY_SIX, endLine: TWENTY_EIGHT });
    expect(findSymbol(symbols, "Service", "class")?.line).toBe(THIRTY_ONE);
    expect(findSymbol(symbols, "Service", "method", "Service")).toMatchObject({
      line: THIRTY_EIGHT,
      endLine: FORTY_SEVEN,
    });
    expect(findSymbol(symbols, "search", "method", "Service")).toMatchObject({
      line: FORTY_NINE,
      endLine: SIXTY_ONE,
    });
    expect(findSymbol(symbols, "Nested", "class", "Service")?.parent).toBe("Service");
    expect(findSymbol(symbols, "tick", "method", "Nested")).toBeDefined();

    const read = await executeReadLinesTool(fence, {
      lineNumbers: false,
      items: [
        { path: "src/Service.java", symbol: "Service" },
        { path: "src/Service.java", symbol: "Service.Service" },
        { path: "src/Service.java", symbol: "Nested.tick" },
      ],
    });
    expect(read.items[ZERO]?.content.startsWith("public sealed class Service")).toBe(true);
    expect(read.items[ONE]?.content.startsWith("    public Service(String name) {")).toBe(true);
    expect(read.items[TWO]?.content).toBe("        synchronized void tick() {\n            return;\n        }");
  });

  it("extracts C# file-scoped and block namespaces, types, delegates, attributes, expression-bodied methods, verbatim/raw strings, and using directives", async () => {
    const ws = await makeWorkspace();
    const csSecret = "CSHARP_SECRET_BODY_VALUE";
    const fileScopedContent = [
      "global using System;",
      "using System.Collections.Generic;",
      "using static System.Math;",
      "using Json = System.Text.Json;",
      "// using Fake.Comment;",
      "namespace Acme.Core;",
      "public delegate Task<int> Handler<T>(string input, T state);",
      "public readonly record struct Coord(int X, int Y);",
      "public record class UserDto(string Id);",
      "public interface IRunner {",
      "    void Execute(string arg);",
      "}",
      "public enum State { Idle, Active }",
      "[Serializable]",
      "public sealed partial class Engine : IRunner {",
      '    private const string Path = @"C:\\temp\\dir\\";',
      '    private const string Quoted = @"say ""class FakeVerbatim {}""";',
      '    private const string Interp = $@"dir\\{Path}\\";',
      '    private const string InterpAlt = @$"dir\\{Path}\\";',
      '    private const string Raw = """',
      "        public class FakeRawClass {",
      "            public void FakeRawMethod() {}",
      "        }",
      '        """;',
      '    private const string FourQuotes = """"',
      '        """public class FakeNestedRaw {}"""',
      '        """";',
      "    private readonly Func<int, int> _fn = x => x * 2;",
      "    public string Name => _name;",
      "    public Engine(string name) : base() {",
      `        var secret = "${csSecret}";`,
      "        using (var s = Open()) {",
      "            using var inner = Open();",
      "            foreach (var c in name) {",
      "                lock (this) { checked { unchecked { } } }",
      "            }",
      "        }",
      "    }",
      "    [Obsolete(\"v1\")] public void Execute(string arg) {",
      `        var secret = "${csSecret}";`,
      "    }",
      `    public int Double(int x) => x * 2 + "${csSecret}".Length;`,
      "    public string Describe(int x) => x switch {",
      '        0 => "zero",',
      `        _ => "${csSecret}"`,
      "    };",
      "    public (bool ok, string err) TryParse<T>(",
      "        string raw",
      "    ) where T : class, new() {",
      '        return (true, "");',
      "    }",
      "}",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "src/Engine.cs", fileScopedContent);

    const blockScopedContent = [
      "namespace Legacy.App {",
      "    using System.IO;",
      "    public struct Box {",
      "        public int Unwrap() => 1;",
      "    }",
      "}",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "src/Legacy.cs", blockScopedContent);

    const fence = await createWorkspaceFence(ws.root);
    const result = await executeOutlineTool(fence, { subpath: "src/Engine.cs", includeImports: true });
    expect(result.fileCount).toBe(ONE);
    expect(result.outline).toContain("=== src/Engine.cs [csharp] ===");
    expect(result.outline).toContain(
      "imports: System, System.Collections.Generic, System.Math, System.Text.Json",
    );
    expect(result.outline).not.toContain("Fake.Comment");
    expect(result.outline).not.toContain("Open");
    expect(JSON.stringify(result)).not.toContain(csSecret);

    const symbols = extractOutlineSymbols(fileScopedContent, "csharp");
    expect(findSymbol(symbols, "FakeVerbatim")).toBeUndefined();
    expect(findSymbol(symbols, "FakeRawClass")).toBeUndefined();
    expect(findSymbol(symbols, "FakeRawMethod")).toBeUndefined();
    expect(findSymbol(symbols, "FakeNestedRaw")).toBeUndefined();
    expect(findSymbol(symbols, "_fn")).toBeUndefined();
    expect(findSymbol(symbols, "Name")).toBeUndefined();
    expect(findSymbol(symbols, "using")).toBeUndefined();
    expect(findSymbol(symbols, "foreach")).toBeUndefined();
    expect(findSymbol(symbols, "lock")).toBeUndefined();
    expect(findSymbol(symbols, "checked")).toBeUndefined();
    expect(findSymbol(symbols, "unchecked")).toBeUndefined();

    expect(findSymbol(symbols, "Acme.Core", "namespace")?.line).toBe(SIX);
    expect(findSymbol(symbols, "Handler", "type", "Acme.Core")?.line).toBe(SEVEN);
    expect(findSymbol(symbols, "Coord", "struct", "Acme.Core")?.line).toBe(EIGHT);
    expect(findSymbol(symbols, "UserDto", "class", "Acme.Core")?.line).toBe(NINE);
    expect(findSymbol(symbols, "IRunner", "interface", "Acme.Core")).toMatchObject({
      line: TEN,
      endLine: TWELVE,
    });
    expect(findSymbol(symbols, "Execute", "method", "IRunner")?.line).toBe(ELEVEN);
    expect(findSymbol(symbols, "State", "enum", "Acme.Core")?.line).toBe(THIRTEEN);
    expect(findSymbol(symbols, "Engine", "class", "Acme.Core")?.line).toBe(FIFTEEN);
    expect(findSymbol(symbols, "Engine", "method", "Engine")).toMatchObject({
      line: THIRTY,
      endLine: THIRTY_EIGHT,
    });
    expect(findSymbol(symbols, "Execute", "method", "Engine")).toMatchObject({
      line: THIRTY_NINE,
      endLine: FORTY + ONE,
    });
    const doubleSym = findSymbol(symbols, "Double", "method", "Engine");
    expect(doubleSym?.line).toBe(FORTY_TWO);
    expect(doubleSym?.signature).toBe("public int Double(int x)");
    const describeSym = findSymbol(symbols, "Describe", "method", "Engine");
    expect(describeSym).toMatchObject({
      line: FORTY_THREE,
      endLine: FORTY_SIX,
      signature: "public string Describe(int x)",
    });
    expect(findSymbol(symbols, "TryParse", "method", "Engine")).toMatchObject({
      line: FORTY_SEVEN,
      endLine: FIFTY_ONE,
    });

    const blockResult = await executeOutlineTool(fence, {
      subpath: "src/Legacy.cs",
      includeImports: true,
    });
    expect(blockResult.outline).toContain("imports: System.IO");
    const blockSymbols = extractOutlineSymbols(blockScopedContent, "csharp");
    expect(findSymbol(blockSymbols, "Legacy.App", "namespace")).toMatchObject({
      line: ONE,
      endLine: SIX,
    });
    expect(findSymbol(blockSymbols, "Box", "struct", "Legacy.App")).toMatchObject({
      line: THREE,
      endLine: FIVE,
    });
    expect(findSymbol(blockSymbols, "Unwrap", "method", "Box")?.line).toBe(FOUR);

    const read = await executeReadLinesTool(fence, {
      lineNumbers: false,
      items: [
        { path: "src/Engine.cs", symbol: "Engine" },
        { path: "src/Engine.cs", symbol: "Engine.Describe" },
        { path: "src/Legacy.cs", symbol: "Box.Unwrap" },
      ],
    });
    expect(read.items[ZERO]?.content.startsWith("public sealed partial class Engine")).toBe(true);
    expect(read.items[ONE]?.content).toBe(
      `    public string Describe(int x) => x switch {\n        0 => "zero",\n        _ => "${csSecret}"\n    };`,
    );
    expect(read.items[TWO]?.content).toBe("        public int Unwrap() => 1;");
  });

  it("handles Kotlin consecutive expression functions, named companions, regex-meta backticks, Java non-sealed/escaped text blocks, and C# interpolated raw strings", async () => {
    const ws = await makeWorkspace();
    const ktContent = [
      'val trailingQuote = """ends with quote""""',
      "fun a(x: Int): Int = x + 1",
      "fun b(x: Int): Int = x + 2",
      "expect class PlatformClock",
      "class Suite {",
      "    companion object Factory : Runnable {",
      "        override fun run() {}",
      "    }",
      "    fun `checks (a + b) == c?`(): Boolean {",
      "        return true",
      "    }",
      "}",
    ].join("\n");
    const javaContent = [
      "public abstract non-sealed class SpecialService extends Service {",
      '    private static final String ESC = """',
      "        class FakeInEscaped {}",
      '        \\\\""";',
      "    public abstract void reset();",
      "    public void close() {}",
      "}",
    ].join("\n");
    const csContent = [
      "using System;",
      "namespace Edge.Cases;",
      "file sealed class InternalWorker : IDisposable {",
      '    private const string InterpRaw = $$"""',
      "        public class FakeInterpRaw {}",
      '        """;',
      "    void IDisposable.Dispose() {",
      "        using StreamReader reader = new StreamReader(path);",
      "        await using var conn = Open();",
      "    }",
      "    public string Sign(int n) =>",
      '        n >= 0 ? "pos" : "neg";',
      "}",
      "public ref struct SpanSlice {",
      "    public int Length() => 0;",
      "}",
    ].join("\n");

    await writeWorkspaceFile(ws.root, "edge.kt", ktContent);
    await writeWorkspaceFile(ws.root, "SpecialService.java", javaContent);
    await writeWorkspaceFile(ws.root, "Edge.cs", csContent);

    const fence = await createWorkspaceFence(ws.root);

    const ktOutline = await executeOutlineTool(fence, { subpath: "edge.kt" });
    expect(ktOutline.outline).toContain("L2 fun a(x: Int): Int");
    expect(ktOutline.outline).toContain("L3 fun b(x: Int): Int");
    expect(ktOutline.outline).toContain("L4 expect class PlatformClock");
    expect(ktOutline.outline).toContain("method override fun Factory.run()");
    expect(ktOutline.outline).toContain("method fun `Suite.checks (a + b) == c?`(): Boolean");

    const ktRead = await executeReadLinesTool(fence, {
      lineNumbers: false,
      items: [
        { path: "edge.kt", symbol: "Factory.run" },
        { path: "edge.kt", symbol: "Suite.checks (a + b) == c?" },
      ],
    });
    expect(ktRead.items[ZERO]?.content).toBe("        override fun run() {}");
    expect(ktRead.items[ONE]?.content).toBe(
      "    fun `checks (a + b) == c?`(): Boolean {\n        return true\n    }",
    );

    const javaSymbols = extractOutlineSymbols(javaContent, "java");
    expect(findSymbol(javaSymbols, "FakeInEscaped")).toBeUndefined();
    expect(findSymbol(javaSymbols, "SpecialService", "class")?.line).toBe(ONE);
    expect(findSymbol(javaSymbols, "reset", "method", "SpecialService")?.line).toBe(FIVE);
    expect(findSymbol(javaSymbols, "close", "method", "SpecialService")?.line).toBe(SIX);

    const csOutline = await executeOutlineTool(fence, { subpath: "Edge.cs", includeImports: true });
    expect(csOutline.outline).toContain("imports: System");
    expect(csOutline.outline).not.toContain("StreamReader");
    expect(csOutline.outline).not.toContain("Open");
    const csSymbols = extractOutlineSymbols(csContent, "csharp");
    expect(findSymbol(csSymbols, "FakeInterpRaw")).toBeUndefined();
    expect(findSymbol(csSymbols, "InternalWorker", "class", "Edge.Cases")?.line).toBe(THREE);
    expect(findSymbol(csSymbols, "Dispose", "method", "InternalWorker")?.line).toBe(SEVEN);
    expect(findSymbol(csSymbols, "Sign", "method", "InternalWorker")).toMatchObject({
      line: ELEVEN,
      endLine: TWELVE,
      signature: "public string Sign(int n)",
    });
    expect(findSymbol(csSymbols, "SpanSlice", "struct", "Edge.Cases")?.line).toBe(FOURTEEN);
    expect(findSymbol(csSymbols, "Length", "method", "SpanSlice")?.line).toBe(FIFTEEN);
  });
});
