package com.gameforge.core;

import com.gameforge.escape.EscapeTemplate;
import com.gameforge.spi.GameTemplate;
import com.networknt.schema.JsonSchema;
import com.networknt.schema.JsonSchemaFactory;
import com.networknt.schema.SpecVersion;

import java.io.IOException;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.ServiceConfigurationError;
import java.util.ServiceLoader;
import java.util.jar.JarFile;

public final class TemplateRegistry implements AutoCloseable {
    public static final class Entry {
        private final GameTemplate template;
        private final String pluginFile;
        private volatile JsonSchema schema;

        private Entry(GameTemplate template, String pluginFile) {
            this.template = template;
            this.pluginFile = pluginFile;
        }

        public GameTemplate template() {
            return template;
        }

        public String pluginFile() {
            return pluginFile;
        }

        public JsonSchema schema() {
            JsonSchema resolved = schema;
            if (resolved != null) return resolved;
            synchronized (this) {
                if (schema == null) {
                    try {
                        schema = Schemas.FACTORY.getSchema(template.descriptor().schema());
                    } catch (RuntimeException exception) {
                        throw new GenerationException("TEMPLATE_FAILURE", "模板的 JSON Schema 无效，请检查插件。");
                    }
                }
                return schema;
            }
        }

        public EngineConfig.CustomTemplateDefinition customDefinition() {
            return template instanceof CustomTemplate custom ? custom.definition() : null;
        }

        public String baseName() {
            return template instanceof CustomTemplate custom ? custom.base().descriptor().name() : null;
        }
    }

    private static final class Schemas {
        private static final JsonSchemaFactory FACTORY =
                JsonSchemaFactory.getInstance(SpecVersion.VersionFlag.V202012);
    }

    private final Map<String, Entry> templates = new LinkedHashMap<>();
    private final List<String> warnings = new ArrayList<>();
    private final List<URLClassLoader> loaders = new ArrayList<>();
    private final List<Path> embeddedJars = new ArrayList<>();

    public TemplateRegistry(Path home, EngineConfig config) {
        register(new BlankTemplate(), null);
        register(new EscapeTemplate(), null);
        for (String jar : config.enabledPlugins().stream().distinct().toList()) {
            try {
                loadPlugin(home.resolve("plugins"), jar);
            } catch (IOException | RuntimeException | LinkageError | ServiceConfigurationError exception) {
                String warning = "跳过插件 " + jar + "（" + exception.getMessage() + "）";
                warnings.add(warning);
                System.err.println(warning);
            }
        }
        for (var definition : config.customTemplates()) {
            var base = templates.get(definition.baseId());
            if (base == null || base.template() instanceof CustomTemplate) continue;
            try {
                register(new CustomTemplate(definition, base.template()), null);
            } catch (RuntimeException exception) {
                warnings.add("跳过自定义模板 " + definition.name() + "（" + exception.getMessage() + "）");
            }
        }
    }

    private void loadPlugin(Path directory, String name) throws IOException {
        if (!name.matches("(?i)[^/\\\\:*?\"<>|\\p{Cntrl}]+\\.jar")) {
            throw new IllegalArgumentException("配置项必须是插件 JAR 文件名");
        }
        Path path = directory.resolve(name);
        if (!Files.isRegularFile(path)) {
            throw new IOException("找不到文件");
        }
        try (var jar = new JarFile(path.toFile())) {
            var portable = TemplatePluginPackage.read(jar, this);
            if (portable != null) {
                register(portable, name);
                return;
            }
        }
        register(loadService(path), name);
    }

    GameTemplate loadEmbeddedBase(byte[] bytes, String baseId) throws IOException {
        Path file = Files.createTempFile("gameforge-base-", ".jar");
        embeddedJars.add(file);
        Files.write(file, bytes);
        GameTemplate base = loadService(file);
        if (!baseId.equals(base.descriptor().id())) {
            throw new IOException("基础玩法 ID 不匹配");
        }
        return base;
    }

    private GameTemplate loadService(Path path) throws IOException {
        URLClassLoader loader = new URLClassLoader(new URL[]{path.toUri().toURL()}, GameTemplate.class.getClassLoader());
        boolean loaded = false;
        try {
            List<ServiceLoader.Provider<GameTemplate>> providers = ServiceLoader.load(GameTemplate.class, loader)
                    .stream().filter(provider -> provider.type().getClassLoader() == loader).toList();
            if (providers.size() != 1) {
                throw new IllegalArgumentException("每个 JAR 必须声明一个 GameTemplate 实现");
            }
            GameTemplate template = providers.getFirst().get();
            loaders.add(loader);
            loaded = true;
            return template;
        } finally {
            if (!loaded) {
                loader.close();
            }
        }
    }

    private void register(GameTemplate template, String pluginFile) {
        var descriptor = template.descriptor();
        if (descriptor.apiVersion() != 1 || descriptor.schemaVersion() < 1) {
            throw new IllegalArgumentException("模板 SPI 或数据版本不受支持");
        }
        if (!descriptor.id().matches("[a-z][a-z0-9-]{0,39}") || templates.containsKey(descriptor.id())) {
            throw new IllegalArgumentException("模板 ID 无效或重复");
        }
        templates.put(descriptor.id(), new Entry(template, pluginFile));
    }

    public Map<String, Entry> entries() {
        return Collections.unmodifiableMap(templates);
    }

    public List<String> warnings() {
        return List.copyOf(warnings);
    }

    @Override
    public void close() {
        for (URLClassLoader loader : loaders) {
            try {
                loader.close();
            } catch (IOException exception) {
                System.err.println("无法关闭模板类加载器：" + exception.getMessage());
            }
        }
        for (Path file : embeddedJars) {
            try {
                Files.deleteIfExists(file);
            } catch (IOException exception) {
                System.err.println("无法清理基础玩法临时文件：" + exception.getMessage());
            }
        }
    }
}
