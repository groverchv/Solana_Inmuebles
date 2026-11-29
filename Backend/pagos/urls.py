from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    TipoPagoViewSet,
    PagoViewSet,
    DetallePagoViewSet,
    HistorialPagoViewSet,
    TipoPlanViewSet,
    PlanViewSet,
    ContratosParaPagoView,
    ConfiguracionSistemaViewSet,
    ReportesAPIView,
    SuscripcionViewSet,
    PagoSuscripcionViewSet,
)

router = DefaultRouter()
router.register(r'tipos-pago', TipoPagoViewSet)
router.register(r'lista', PagoViewSet)
router.register(r'detalles', DetallePagoViewSet)
router.register(r'historial', HistorialPagoViewSet)
router.register(r'tipos-plan', TipoPlanViewSet)
router.register(r'planes', PlanViewSet)
router.register(r'configuracion', ConfiguracionSistemaViewSet, basename='configuracion-sistema')
router.register(r'suscripciones', SuscripcionViewSet, basename='suscripciones')
router.register(r'pagos-suscripcion', PagoSuscripcionViewSet, basename='pagos-suscripcion')

router.register(r'panel/lista', PagoViewSet, basename='panel-pagos')
router.register(r'panel/historial', HistorialPagoViewSet, basename='panel-historial')

urlpatterns = [
    path('', include(router.urls)),
    # ─── Pagos on-chain: escrow USDC Solana + ramp Pollar (via solana-gateway :4000) ───
    path('pagos/contratos/', ContratosParaPagoView.as_view(), name='pagos-contratos'),

    # ─── Reportes ──────────────────────────────────────────────
    path('reportes/', ReportesAPIView.as_view(), name='reportes'),
]
