<?php
/**
 * Plugin Name: Benavera Pagaleve Bridge & Hardening
 * Description: Must-Use plugin oficial da infraestrutura auxiliar Benavera (pagamentos.benavera.com.br).
 *              Garante checkout guest-only sem conta, foco no Pagaleve, identidade Benavera,
 *              bloqueio de catálogo público/indexação e endurecimento de segurança.
 * Version: 1.0.0
 * Author: Benavera Engenharia
 */

if (!defined('ABSPATH')) {
    exit;
}

// Evita persistir dados do checkout, credenciais e URLs privadas em WC_Logger.
add_filter('woocommerce_logger_log_message', static function ($message, $level, $context) {
    return stripos((string) ($context['source'] ?? ''), 'pagaleve') !== false ? null : $message;
}, PHP_INT_MAX, 3);

// Permite reabrir a interface nativa sem reativar o plugin ou transmitir dados.
add_filter('plugin_action_links_wc-pagaleve/wc-pagaleve.php', static function ($links) {
    if (current_user_can('manage_woocommerce')) {
        $url = admin_url('admin.php?page=wc-settings&tab=pagaleve-settings&wc-pagaleve-onboarding=true');
        $links[] = '<a href="' . esc_url($url) . '">Abrir cadastro Pagaleve</a>';
    }
    return $links;
});

// 1. Hardening básico de WordPress
add_filter('xmlrpc_enabled', '__return_false');
remove_action('wp_head', 'wp_generator');
add_filter('the_generator', '__return_empty_string');

// Bloqueia enumeração de usuários via ?author=N
add_action('template_redirect', function () {
    if (!is_admin() && isset($_GET['author']) && is_numeric($_GET['author'])) {
        wp_safe_redirect(defined('BENAVERA_MAIN_SITE_URL') ? BENAVERA_MAIN_SITE_URL : 'https://www.benavera.com.br', 301);
        exit;
    }
});

// Restringe listagem pública de usuários na REST API do WordPress
add_filter('rest_endpoints', function ($endpoints) {
    if (!is_user_logged_in()) {
        unset($endpoints['/wp/v2/users']);
        unset($endpoints['/wp/v2/users/(?P<id>[\d]+)']);
    }
    return $endpoints;
});

// 2. Bloqueia vitrine/catálogo público — apenas checkout/order-pay, wc-api, REST API e wp-admin ficam acessíveis
add_action('template_redirect', function () {
    if (is_admin() || wp_doing_ajax() || wp_doing_cron()) {
        return;
    }
    if (defined('REST_REQUEST') && REST_REQUEST) {
        return;
    }

    $uri = isset($_SERVER['REQUEST_URI']) ? (string) $_SERVER['REQUEST_URI'] : '/';
    $isAllowedCheckout = (
        strpos($uri, '/checkout') === 0 ||
        strpos($uri, '/finalizar-compra') === 0 ||
        strpos($uri, '/wc-api/') !== false ||
        strpos($uri, '/wp-json/') !== false ||
        strpos($uri, '/wp-login.php') === 0 ||
        isset($_GET['pay_for_order']) ||
        isset($_GET['wc-ajax'])
    );

    if (!$isAllowedCheckout && (is_front_page() || is_home() || is_shop() || is_product() || is_product_category() || is_archive())) {
        $target = defined('BENAVERA_MAIN_SITE_URL') ? BENAVERA_MAIN_SITE_URL : 'https://www.benavera.com.br';
        wp_redirect($target, 302);
        exit;
    }
}, 1);

// Garante meta robots noindex em toda página transacional
add_action('wp_head', function () {
    echo '<meta name="robots" content="noindex, nofollow, noarchive" />' . "\n";
}, 1);

// 3. Checkout Guest-Only sem exigir login ou criação de conta do paciente
add_filter('woocommerce_checkout_registration_required', '__return_false');
add_filter('woocommerce_enable_guest_checkout', function () {
    return 'yes';
});

// Permite reabrir link pendente/falho em order-pay quando necessário
add_filter('woocommerce_valid_order_statuses_for_payment', function ($statuses) {
    if (!is_array($statuses)) {
        $statuses = [];
    }
    if (!in_array('pending', $statuses, true)) {
        $statuses[] = 'pending';
    }
    if (!in_array('failed', $statuses, true)) {
        $statuses[] = 'failed';
    }
    return $statuses;
}, 10, 1);

// Garante que pedidos guest (customer_id = 0) com key válida nunca redirecionem para login no order-pay
add_filter('user_has_cap', function ($allcaps, $caps, $args) {
    if (!isset($caps[0]) || $caps[0] !== 'pay_for_order') {
        return $allcaps;
    }
    if (empty($args[2])) {
        return $allcaps;
    }
    $order = wc_get_order((int) $args[2]);
    if ($order && (int) $order->get_user_id() === 0) {
        $key = isset($_GET['key']) ? sanitize_text_field(wp_unslash($_GET['key'])) : '';
        if ($key !== '' && hash_equals((string) $order->get_order_key(), $key)) {
            $allcaps['pay_for_order'] = true;
        }
    }
    return $allcaps;
}, 10, 3);

// Pré-seleciona o gateway oficial Pagaleve quando disponível na tela order-pay
add_filter('woocommerce_available_payment_gateways', function ($gateways) {
    if (!is_array($gateways) || empty($gateways)) {
        return $gateways;
    }
    if (!is_wc_endpoint_url('order-pay')) {
        return $gateways;
    }

    $pagaleveGateways = [];
    foreach ($gateways as $id => $gateway) {
        if (stripos((string) $id, 'pagaleve') !== false) {
            $pagaleveGateways[$id] = $gateway;
        }
    }

    // Quando o plugin Pagaleve estiver ativo/configurado, prioriza exclusivamente Pagaleve nos links Benavera
    if (!empty($pagaleveGateways)) {
        return $pagaleveGateways;
    }

    return $gateways;
}, 20);

// 4. Visual limpo com identidade Benavera na tela /checkout/order-pay/
add_action('wp_head', function () {
    if (!function_exists('is_wc_endpoint_url') || !is_wc_endpoint_url('order-pay')) {
        return;
    }
    ?>
    <style id="benavera-order-pay-style">
        body.woocommerce-order-pay {
            background: #f8fafc !important;
            font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
            color: #0f172a !important;
        }
        body.woocommerce-order-pay header.wp-block-template-part,
        body.woocommerce-order-pay footer.wp-block-template-part,
        body.woocommerce-order-pay .site-header,
        body.woocommerce-order-pay .site-footer,
        body.woocommerce-order-pay .storefront-breadcrumb,
        body.woocommerce-order-pay nav.woocommerce-breadcrumb {
            display: none !important;
        }
        body.woocommerce-order-pay .benavera-pay-header {
            background: linear-gradient(135deg, #1c1d4c 0%, #4040ca 100%);
            color: #ffffff;
            padding: 18px 24px;
            margin-bottom: 24px;
            box-shadow: 0 8px 24px rgba(28, 29, 76, 0.14);
        }
        body.woocommerce-order-pay .benavera-pay-header-inner {
            max-width: 780px;
            margin: 0 auto;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            flex-wrap: wrap;
        }
        body.woocommerce-order-pay .benavera-brand {
            display: flex;
            align-items: center;
            gap: 10px;
            font-weight: 800;
            font-size: 18px;
            letter-spacing: -0.02em;
        }
        body.woocommerce-order-pay .benavera-badge {
            width: 34px;
            height: 34px;
            border-radius: 10px;
            background: rgba(255, 255, 255, 0.18);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-weight: 900;
        }
        body.woocommerce-order-pay .benavera-pill {
            font-size: 12px;
            font-weight: 700;
            background: rgba(16, 185, 129, 0.22);
            border: 1px solid rgba(167, 243, 208, 0.45);
            color: #ecfdf5;
            padding: 5px 12px;
            border-radius: 999px;
        }
        body.woocommerce-order-pay .woocommerce {
            max-width: 780px !important;
            margin: 0 auto 48px !important;
            background: #ffffff;
            border: 1px solid #e2e8f0;
            border-radius: 18px;
            padding: 28px !important;
            box-shadow: 0 14px 36px rgba(15, 23, 42, 0.06);
        }
        body.woocommerce-order-pay #place_order {
            background: linear-gradient(135deg, #059669 0%, #047857 100%) !important;
            border: none !important;
            border-radius: 12px !important;
            padding: 15px 24px !important;
            font-size: 15px !important;
            font-weight: 800 !important;
            width: 100%;
            color: #ffffff !important;
        }
    </style>
    <?php
}, 99);

add_action('wp_body_open', function () {
    if (!function_exists('is_wc_endpoint_url') || !is_wc_endpoint_url('order-pay')) {
        return;
    }
    $isSandbox = !defined('BENAVERA_PAGALEVE_MODE') || BENAVERA_PAGALEVE_MODE !== 'production';
    ?>
    <div class="benavera-pay-header">
        <div class="benavera-pay-header-inner">
            <div class="benavera-brand">
                <span class="benavera-badge">B</span>
                <span>Benavera · Pix Parcelado</span>
            </div>
            <div class="benavera-pill">
                <?php echo $isSandbox ? 'Ambiente de Testes (Sandbox)' : 'Checkout Seguro Pagaleve'; ?>
            </div>
        </div>
    </div>
    <?php
});

// 5. Endpoint leve de healthcheck (sem dados sensíveis) para validação pelo painel Benavera Admin
add_action('rest_api_init', function () {
    register_rest_route('benavera-pagamentos/v1', '/health', [
        'methods'             => 'GET',
        'permission_callback' => '__return_true',
        'callback'            => function () {
            $wcActive = class_exists('WooCommerce');
            $pagaleveActive = false;
            $pagaleveVersion = null;
            $pagaleveGateways = [];

            if (!function_exists('is_plugin_active')) {
                require_once ABSPATH . 'wp-admin/includes/plugin.php';
            }
            foreach (get_plugins() as $file => $info) {
                if (stripos($file, 'pagaleve') !== false) {
                    if (is_plugin_active($file)) {
                        $pagaleveActive = true;
                        $pagaleveVersion = isset($info['Version']) ? (string) $info['Version'] : null;
                    }
                }
            }

            if ($wcActive && function_exists('WC') && WC()->payment_gateways()) {
                foreach (WC()->payment_gateways()->payment_gateways() as $id => $gw) {
                    if (stripos((string) $id, 'pagaleve') !== false) {
                        $pagaleveGateways[] = [
                            'id'      => (string) $id,
                            'enabled' => ($gw->enabled === 'yes'),
                            'title'   => (string) $gw->get_title(),
                        ];
                    }
                }
            }

            return rest_ensure_response([
                'ok'               => true,
                'service'          => 'benavera-pagamentos-woocommerce',
                'wordpress'        => get_bloginfo('version'),
                'woocommerce'      => $wcActive && defined('WC_VERSION') ? WC_VERSION : null,
                'woocommerceActive'=> $wcActive,
                'brazilFieldsActive' => class_exists('Extra_Checkout_Fields_For_Brazil'),
                'pagaleveActive'   => $pagaleveActive,
                'pagaleveVersion'  => $pagaleveVersion,
                'pagaleveGateways' => $pagaleveGateways,
                'environment'      => defined('BENAVERA_PAGALEVE_MODE') ? BENAVERA_PAGALEVE_MODE : 'sandbox',
                'guestCheckout'    => get_option('woocommerce_enable_guest_checkout') === 'yes',
            ]);
        },
    ]);
});
