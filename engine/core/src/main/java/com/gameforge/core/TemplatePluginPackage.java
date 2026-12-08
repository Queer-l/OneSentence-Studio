package com.gameforge.core;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gameforge.spi.GameTemplate;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.jar.JarOutputStream;

/**
 * 界面创建的自建模板包格式。
 *
 * <p>包内至少包含 {@code META-INF/gameforge-template.json}，可选 game.html、
 * cover 展示图和 base.jar 内嵌基础插件。HTML 上限 256 KB，封面上限 1 MB，
 * base.jar 上限 32 MB。
 */
public final class TemplatePluginPackage {
    private static final String METADATA = "META-INF/gameforge-template.json";
    private static final String HTML = "game.html";
    private static final String COVER = "cover";
    private static final String BASE = "base.jar";
    private static final int MAX_HTML_BYTES = 256 * 1024;
    private static final int MAX_COVER_BYTES = 1024 * 1024;
    private static final int MAX_BASE_BYTES = 32 * 1024 * 1024;
    private static final ObjectMapper JSON = new ObjectMapper();

    /** 模板包元数据；formatVersion 当前为 1。 */
    public record Metadata(int formatVersion, String id, String name, String description,
                    String baseId, String defaults, String htmlName) {
        EngineConfig.CustomTemplateDefinition definition(JarFile jar) throws IOException {
            var html = htmlName == null ? null : new EngineConfig.TemplateHtml(
                    htmlName, new String(read(jar, HTML, MAX_HTML_BYTES), StandardCharsets.UTF_8));
            return new EngineConfig.CustomTemplateDefinition(id, name, description, baseId, defaults, html, null);
        }
    }

    public record PackageInfo(@JsonUnwrapped Metadata metadata, boolean hasCover) {}

    public record Cover(String mime, byte[] bytes) {}

    private TemplatePluginPackage() {}

    /** 扫描目录，读取所有自建模板包的元数据与封面状态。 */
    public static Map<String, PackageInfo> list(Path directory) throws IOException {
        var packages = new LinkedHashMap<String, PackageInfo>();
        if (!Files.isDirectory(directory)) return packages;
        try (var files = Files.list(directory)) {
            for (Path file : files.filter(Files::isRegularFile)
                    .filter(path -> path.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".jar")).toList()) {
                try (var jar = new JarFile(file.toFile())) {
                    var metadata = metadata(jar);
                    var cover = jar.getJarEntry(COVER);
                    boolean hasCover = cover != null && cover.getSize() > 0 && cover.getSize() <= MAX_COVER_BYTES;
                    if (metadata != null) packages.put(file.getFileName().toString(), new PackageInfo(metadata, hasCover));
                } catch (IOException ignored) {
                }
            }
        }
        return packages;
    }

    /** 生成自建模板包 JAR；基础模板是独立插件时把 base.jar 一并打包。 */
    public static String write(TemplateRegistry registry, EngineConfig.CustomTemplateDefinition definition,
                               Path plugins, Path output) {
        checkDefinition(definition);
        var base = registry.entries().get(definition.baseId());
        if (base == null || base.template() instanceof CustomTemplate) {
            throw new GenerationException("INVALID_BASE_TEMPLATE", "基础模板不可用，请重新选择。");
        }

        String filename = definition.id() + ".jar";
        try {
            byte[] baseBytes = null;
            if (base.pluginFile() != null) {
                try (var input = Files.newInputStream(plugins.resolve(base.pluginFile()))) {
                    baseBytes = input.readNBytes(MAX_BASE_BYTES + 1);
                }
                if (baseBytes.length > MAX_BASE_BYTES) {
                    throw new GenerationException("PLUGIN_PACKAGE_FAILED", "基础插件文件超过 32 MB。");
                }
            }
            writePackage(definition, baseBytes, output.resolve(filename));
            return filename;
        } catch (IOException exception) {
            throw new GenerationException("PLUGIN_PACKAGE_FAILED", "无法生成模板插件 JAR。");
        }
    }

    public static void rewrite(Path source, Path output, String name, String description, String defaults,
                               EngineConfig.TemplateHtml html, boolean keepHtml, byte[] cover, boolean keepCover) {
        try (var jar = new JarFile(source.toFile())) {
            var metadata = metadata(jar);
            if (metadata == null) throw new GenerationException("INVALID_TEMPLATE", "此 JAR 没有可编辑的模板资料。");
            var previous = metadata.definition(jar);
            byte[] nextCover = keepCover && jar.getJarEntry(COVER) != null ? read(jar, COVER, MAX_COVER_BYTES) : cover;
            var next = new EngineConfig.CustomTemplateDefinition(previous.id(), name, description,
                    previous.baseId(), defaults, keepHtml ? previous.html() : html, nextCover);
            checkDefinition(next);
            byte[] base = jar.getJarEntry(BASE) == null ? null : read(jar, BASE, MAX_BASE_BYTES);
            writePackage(next, base, output.resolve(source.getFileName()));
        } catch (IOException exception) {
            throw new GenerationException("PLUGIN_PACKAGE_FAILED", "无法读取或重新打包模板 JAR。");
        }
    }

    private static void writePackage(EngineConfig.CustomTemplateDefinition definition, byte[] base, Path target)
            throws IOException {
        var html = definition.html();
        var metadata = new Metadata(1, definition.id(), definition.name(), definition.description(),
                definition.baseId(), definition.defaults(), html == null ? null : html.name());
        Files.createDirectories(target.getParent());
        try (var jar = new JarOutputStream(Files.newOutputStream(target))) {
            put(jar, METADATA, JSON.writeValueAsBytes(metadata));
            if (html != null) put(jar, HTML, html.source().getBytes(StandardCharsets.UTF_8));
            if (definition.cover() != null) put(jar, COVER, definition.cover());
            if (base != null) put(jar, BASE, base);
        }
    }

    /** 读取模板包封面；不是模板包或封面损坏时返回 TEMPLATE_COVER_UNAVAILABLE。 */
    public static Cover readCover(Path source) {
        try (var jar = new JarFile(source.toFile())) {
            if (metadata(jar) == null) throw new IOException("模板包资料缺失");
            byte[] bytes = read(jar, COVER, MAX_COVER_BYTES);
            return new Cover(coverMime(bytes), bytes);
        } catch (IOException exception) {
            throw new GenerationException("TEMPLATE_COVER_UNAVAILABLE", "无法读取模板展示图片。");
        }
    }

    private static Metadata metadata(JarFile jar) throws IOException {
        if (jar.getJarEntry(METADATA) == null) return null;
        var metadata = JSON.readValue(read(jar, METADATA, 32 * 1024), Metadata.class);
        if (metadata == null || metadata.formatVersion() != 1) {
            throw new IOException("模板包格式不受支持");
        }
        return metadata;
    }

    /**
     * 读取模板包并绑定基础模板。
     * 没有元数据的 JAR 返回 null，交回 ServiceLoader 插件加载路径。
     */
    static CustomTemplate read(JarFile jar, TemplateRegistry registry) throws IOException {
        var metadata = metadata(jar);
        if (metadata == null) return null;
        var definition = metadata.definition(jar);
        checkDefinition(definition);
        GameTemplate base;
        if (jar.getJarEntry(BASE) != null) {
            base = registry.loadEmbeddedBase(read(jar, BASE, MAX_BASE_BYTES), definition.baseId());
        } else {
            var entry = registry.entries().get(definition.baseId());
            if (entry == null || entry.pluginFile() != null || entry.template() instanceof CustomTemplate) {
                throw new IOException("模板包缺少基础玩法");
            }
            base = entry.template();
        }
        return new CustomTemplate(definition, base);
    }

    private static void checkDefinition(EngineConfig.CustomTemplateDefinition definition) {
        if (definition == null || !text(definition.id(), 40) || !definition.id().matches("[a-z][a-z0-9-]*")
                || !text(definition.baseId(), 40) || !text(definition.name(), 60)
                || !text(definition.description(), 240) || !text(definition.defaults(), 1500)) {
            throw new GenerationException("INVALID_TEMPLATE", "模板信息不完整或格式有误。");
        }
        var html = definition.html();
        if (html != null && (!text(html.name(), 255) || html.source() == null || html.source().isBlank()
                || html.source().getBytes(StandardCharsets.UTF_8).length > MAX_HTML_BYTES)) {
            throw new GenerationException("INVALID_TEMPLATE_HTML", "HTML 文件为空或超过 256 KB。");
        }
        if (definition.cover() != null) coverMime(definition.cover());
    }

    private static String coverMime(byte[] cover) {
        if (cover.length <= MAX_COVER_BYTES) {
            String header = HexFormat.of().formatHex(cover, 0, Math.min(cover.length, 12));
            if (header.startsWith("89504e470d0a1a0a")) return "image/png";
            if (header.startsWith("ffd8ff")) return "image/jpeg";
            if (header.startsWith("52494646") && header.endsWith("57454250") && header.length() == 24) return "image/webp";
        }
        throw new GenerationException("INVALID_TEMPLATE_COVER", "请选择不超过 1 MB 的 PNG、JPEG 或 WebP 图片。");
    }

    private static boolean text(String value, int maxLength) {
        return value != null && !value.isBlank() && value.length() <= maxLength;
    }

    private static void put(JarOutputStream jar, String entry, byte[] bytes) throws IOException {
        jar.putNextEntry(new JarEntry(entry));
        jar.write(bytes);
        jar.closeEntry();
    }

    private static byte[] read(JarFile jar, String name, int limit) throws IOException {
        var entry = jar.getJarEntry(name);
        if (entry == null || entry.isDirectory() || entry.getSize() > limit) {
            throw new IOException("模板包文件缺失或过大：" + name);
        }
        try (var input = jar.getInputStream(entry)) {
            byte[] bytes = input.readNBytes(limit + 1);
            if (bytes.length > limit) throw new IOException("模板包文件过大：" + name);
            return bytes;
        }
    }
}
