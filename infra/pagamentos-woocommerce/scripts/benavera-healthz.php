<?php
// Healthcheck leve para Render / Docker (sem expor segredos ou depender do banco durante o boot)
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');
http_response_code(200);
echo json_encode([
    'ok' => true,
    'service' => 'benavera-pagamentos-woocommerce',
    'environment' => getenv('PAGALEVE_ENVIRONMENT') ?: 'sandbox',
]);
