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

/**
 * 模板注册表：合并内置模板、启用插件和界面创建的自建模板。
 *
 * <p>加载顺序：
 * <ol>
 *   <li>内置 blank、escape，始终可用；</li>
 *   <li>{@code config.json} 的 {@code enabledPlugins}，从 {@code home/plugins}
 *       逐个加载 JAR；</li>
 *   <li>{@code config.json} 的 {@code customTemplates}，基于已注册模板创建。</li>
 * </ol>
 *
 * <p>单个插件或自建模板加载失败只记录 warning，不影响其他模板。
 */
public final class TemplateRegistry implements AutoCloseable {
    /** 注册表中的一项；pluginFile 为插件 JAR 文件名，内置模板为 null。 */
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

        /** 首次需要校验时才编译 Schema，避免 listTemplates 付出编译成本。 */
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

        /** 自建模板的原始定义；普通模板返回 null。 */
        public EngineConfig.CustomTemplateDefinition customDefinition() {
            return template instanceof CustomTemplate custom ? custom.definition() : null;
        }

        /** 自建模板的基础模板名；普通模板返回 null。 */
        public String baseName() {
            return template instanceof CustomTemplate custom ? custom.base().descriptor().name() : null;
        }
    }

    /** 延迟持有的 JSON Schema 工厂，供所有模板共用。 */
    private static final class Schemas {
        private static final JsonSchemaFactory FACTORY =
                JsonSchemaFactory.getInstance(SpecVersion.VersionFlag.V202012);
    }

    private final Map<String, Entry> templates = new LinkedHashMap<>();
    private final List<String> warnings = new ArrayList<>();
    private final List<URLClassLoader> loaders = new ArrayList<>();
    private final List<Path> embeddedJars = new ArrayList<>();

    public TemplateRegistry(Path home, EngineConfig config) {
        // 内置模板不依赖外部 JAR，保证空模板和密室始终可用。
        register(new BlankTemplate(), null);
        register(new EscapeTemplate(), null);
        // 只加载配置中启用的插件；单个插件失败只告警，其他模板继续可用。
        for (String jar : config.enabledPlugins().stream().distinct().toList()) {
            try {
                loadPlugin(home.resolve("plugins"), jar);
            } catch (IOException | RuntimeException | LinkageError | ServiceConfigurationError exception) {
                String warning = "跳过插件 " + jar + "（" + exception.getMessage() + "）";
                warnings.add(warning);
                System.err.println(warning);
            }
        }
        // 界面创建的自建模板基于已注册的基础模板，必须在内置模板和插件之后处理。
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

    /**
     * 加载一个插件 JAR。
     *
     * <p>先尝试界面创建的自建模板包（JAR 内含
     * {@code META-INF/gameforge-template.json}），否则按 ServiceLoader
     * 方式加载 SPI 实现。文件名必须是简单 {@code .jar} 名，不能带目录分隔符。
     */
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

    /**
     * 加载自建模板包内嵌的 base.jar。
     * 先写入临时文件再按 SPI 加载，并校验基础模板 ID 与模板包声明一致。
     */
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

    /**
     * 用独立类加载器发现并实例化插件。
     *
     * <p>父加载器是 SPI 所在类加载器，因此插件只需把 template-spi 声明为
     * provided，不必把 SPI 或 Jackson 打进 JAR。每个 JAR 必须声明且只能声明
     * 一个 GameTemplate 实现；加载失败时关闭类加载器。
     */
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

    /** 注册模板前检查 SPI 版本、数据版本、ID 格式与重复。 */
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

    /** 释放插件类加载器，并删除内嵌 base.jar 的临时文件。 */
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
