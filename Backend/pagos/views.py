from django.utils.decorators import method_decorator
from django.views.decorators.cache import cache_page
"""
NOTA: Los pagos con Stripe fueron reemplazados por el escrow USDC en Solana + ramp Pollar (BOB QR).
Este modulo queda como legacy; los endpoints nuevos viven en solana-gateway/src/routes/.
"""
import json
from decimal import Decimal
from django.conf import settings
from django.http import HttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.utils.decorators import method_decorator
from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.response import Response
from rest_framework.views import APIView
from django.db.models import Q

from .models import (
    TipoPago, Pago, DetallePago, HistorialPago, TipoPlan, Plan,
    ConfiguracionSistema, Suscripcion, PagoSuscripcion,
)
from .serializers import (
    TipoPagoSerializer,
    PagoSerializer,
    DetallePagoSerializer,
    HistorialPagoSerializer,
    TipoPlanSerializer,
    PlanSerializer,
    SuscripcionSerializer,
    PagoSuscripcionSerializer,
)
from inmuebles.models import Contrato, Inmueble
from usuarios.models import Mensaje, Chat, Notificacion
from .services.comisiones_service import calcular_y_generar_comision


class TipoPagoViewSet(viewsets.ModelViewSet):
    """CRUD para tipos de pago."""
    queryset = TipoPago.objects.all()
    serializer_class = TipoPagoSerializer


class PagoViewSet(viewsets.ModelViewSet):
    """CRUD para pagos."""
    queryset = Pago.objects.all()
    serializer_class = PagoSerializer

    def get_queryset(self):
        user = self.request.user
        qs = Pago.objects.select_related('contrato', 'tipo_pago', 'usuario').prefetch_related('detalles')
        if not user.is_authenticated: return qs.none()
        if (user.is_staff or user.rol == 'admin') and self.request.query_params.get('personal') != 'true':
            return qs.all()
        # Dueño del pago o dueño del inmueble asociado al contrato
        from django.db.models import Q
        return qs.filter(Q(usuario=user) | Q(contrato__inmueble__propietario=user))

    def perform_create(self, serializer):
        serializer.save(usuario=self.request.user)


class DetallePagoViewSet(viewsets.ModelViewSet):
    """CRUD para detalles de pago."""
    queryset = DetallePago.objects.select_related('pago').all()
    serializer_class = DetallePagoSerializer


class HistorialPagoViewSet(viewsets.ReadOnlyModelViewSet):
    """Solo lectura para historial de pagos."""
    queryset = HistorialPago.objects.all()
    serializer_class = HistorialPagoSerializer

    def get_queryset(self):
        user = self.request.user
        qs = HistorialPago.objects.select_related('pago', 'usuario')
        if not user.is_authenticated: return qs.none()
        if (user.is_staff or user.rol == 'admin') and self.request.query_params.get('personal') != 'true':
            return qs.all()
        # Solo lo relacionado a sus propios pagos
        from django.db.models import Q
        return qs.filter(Q(pago__usuario=user) | Q(pago__contrato__inmueble__propietario=user))


@method_decorator(cache_page(300), name='list')
class TipoPlanViewSet(viewsets.ModelViewSet):
    """CRUD para tipos de plan."""
    queryset = TipoPlan.objects.all()
    serializer_class = TipoPlanSerializer


@method_decorator(cache_page(300), name='list')
class PlanViewSet(viewsets.ModelViewSet):
    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.AllowAny()]
        return [permissions.IsAuthenticated()]
    """CRUD para planes."""
    queryset = Plan.objects.select_related('tipo_plan').all()
    serializer_class = PlanSerializer

    def get_queryset(self):
        if self.action == 'list' and not self.request.user.is_staff:
            return Plan.objects.select_related('tipo_plan').filter(activo=True)
        return super().get_queryset()


class SuscripcionViewSet(viewsets.ReadOnlyModelViewSet):
    """Historial de suscripciones del usuario + flujo de contratación."""
    serializer_class = SuscripcionSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        if self.request.user.is_staff:
            return Suscripcion.objects.select_related('usuario', 'plan').all()
        return Suscripcion.objects.filter(usuario=self.request.user).select_related('plan')

    @action(detail=False, methods=['get'], url_path='mi-plan')
    def mi_plan(self, request):
        """Plan vigente del usuario + uso actual (propiedades, fotos, visitas)."""
        from .services_plan import plan_activo, inmuebles_activos
        plan = plan_activo(request.user)
        if plan is None:
            return Response({'plan': None, 'uso': {'inmuebles': 0}, 'vistas': None})
        sus = Suscripcion.objects.filter(
            usuario=request.user, estado=Suscripcion.Estado.ACTIVA
        ).select_related('plan').first()
        vistas = None
        if plan.permite_estadisticas:
            vistas = sum(
                Inmueble.objects.filter(propietario=request.user).values_list('vistas', flat=True)
            )
        pendiente = PagoSuscripcion.objects.filter(
            usuario=request.user,
            estado__in=[PagoSuscripcion.Estado.PENDIENTE, PagoSuscripcion.Estado.EN_REVISION],
        ).select_related('plan').first()
        return Response({
            'plan': PlanSerializer(plan).data,
            'suscripcion': SuscripcionSerializer(sus).data if sus else None,
            'uso': {'inmuebles': inmuebles_activos(request.user)},
            'vistas': vistas,
            'pago_pendiente': PagoSuscripcionSerializer(pendiente).data if pendiente else None,
        })

    @action(detail=False, methods=['post'], url_path='checkout')
    def checkout(self, request):
        """Inicia la contratación de un plan: crea el pago pendiente.

        Para el plan gratuito activa la suscripción directamente.
        """
        plan_id = request.data.get('plan_id')
        metodo = request.data.get('metodo', PagoSuscripcion.Metodo.QR)
        plan = Plan.objects.filter(id=plan_id, activo=True).first()
        if plan is None:
            return Response({'error': 'Plan no encontrado.'}, status=status.HTTP_404_NOT_FOUND)

        if plan.precio == 0:
            from .services_plan import plan_activo
            plan_activo(request.user)
            return Response({'ok': True, 'mensaje': f'Plan {plan.nombre} activo.'})

        # No duplicar pagos abiertos del mismo plan
        abierto = PagoSuscripcion.objects.filter(
            usuario=request.user, plan=plan,
            estado__in=[PagoSuscripcion.Estado.PENDIENTE, PagoSuscripcion.Estado.EN_REVISION],
        ).first()
        if abierto:
            return Response(PagoSuscripcionSerializer(abierto).data, status=status.HTTP_200_OK)

        pago = PagoSuscripcion.objects.create(
            usuario=request.user, plan=plan, monto=plan.precio, metodo=metodo,
        )
        return Response(PagoSuscripcionSerializer(pago).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], url_path='comprobante')
    def comprobante(self, request, pk=None):
        """Sube el comprobante del pago → pasa a revisión."""
        pago = PagoSuscripcion.objects.filter(
            pk=pk, usuario=request.user, estado=PagoSuscripcion.Estado.PENDIENTE
        ).first()
        if pago is None:
            return Response({'error': 'Pago no encontrado o ya procesado.'}, status=status.HTTP_404_NOT_FOUND)
        archivo = request.FILES.get('comprobante')
        if not archivo:
            return Response({'error': 'Falta el archivo del comprobante.'}, status=status.HTTP_400_BAD_REQUEST)
        pago.comprobante = archivo
        pago.referencia = request.data.get('referencia', '')
        pago.estado = PagoSuscripcion.Estado.EN_REVISION
        pago.save()
        return Response(PagoSuscripcionSerializer(pago).data)


class PagoSuscripcionViewSet(viewsets.ReadOnlyModelViewSet):
    """Historial de pagos de suscripción (admin ve todo)."""
    serializer_class = PagoSuscripcionSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        if self.request.user.is_staff:
            return PagoSuscripcion.objects.select_related('usuario', 'plan').all()
        return PagoSuscripcion.objects.filter(usuario=self.request.user).select_related('plan')

    @action(detail=True, methods=['post'], url_path='cancelar')
    def cancelar(self, request, pk=None):
        """El usuario cancela su pago pendiente o en revisión."""
        pago = PagoSuscripcion.objects.filter(
            pk=pk, usuario=request.user,
            estado__in=[PagoSuscripcion.Estado.PENDIENTE, PagoSuscripcion.Estado.EN_REVISION],
        ).first()
        if pago is None:
            return Response({'error': 'Pago no encontrado o ya procesado.'}, status=status.HTTP_404_NOT_FOUND)
        pago.estado = PagoSuscripcion.Estado.CANCELADO
        pago.save(update_fields=['estado'])
        return Response({'ok': True})

    @action(detail=True, methods=['post'], url_path='confirmar')
    def confirmar(self, request, pk=None):
        """Solo staff: marca el pago como completado → activa el plan."""
        if not request.user.is_staff:
            return Response({'error': 'Solo administración.'}, status=status.HTTP_403_FORBIDDEN)
        pago = PagoSuscripcion.objects.filter(
            pk=pk, estado=PagoSuscripcion.Estado.EN_REVISION
        ).first()
        if pago is None:
            return Response({'error': 'Pago no está en revisión.'}, status=status.HTTP_404_NOT_FOUND)
        pago.estado = PagoSuscripcion.Estado.COMPLETADO
        pago.save()  # dispara activar_suscripcion en save()
        return Response(PagoSuscripcionSerializer(pago).data)

    @action(detail=True, methods=['post'], url_path='rechazar')
    def rechazar(self, request, pk=None):
        if not request.user.is_staff:
            return Response({'error': 'Solo administración.'}, status=status.HTTP_403_FORBIDDEN)
        pago = PagoSuscripcion.objects.filter(
            pk=pk, estado=PagoSuscripcion.Estado.EN_REVISION
        ).first()
        if pago is None:
            return Response({'error': 'Pago no está en revisión.'}, status=status.HTTP_404_NOT_FOUND)
        pago.estado = PagoSuscripcion.Estado.RECHAZADO
        pago.save()
        return Response(PagoSuscripcionSerializer(pago).data)

class ContratosParaPagoView(APIView):
    """
    Devuelve los contratos activos de un inmueble vinculado
    a un chat, para que el propietario pueda seleccionar cuál
    contrato cobrar.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        chat_id = request.query_params.get('chat_id')
        inmueble_id = request.query_params.get('inmueble_id')

        user = request.user
        qs = Contrato.objects.select_related('inmueble', 'inquilino', 'tipo_contrato')

        if inmueble_id:
            qs = qs.filter(inmueble_id=inmueble_id, inmueble__propietario=user)
        elif chat_id:
            try:
                chat = Chat.objects.get(id=chat_id)
                if chat.inmueble:
                    qs = qs.filter(inmueble=chat.inmueble, inmueble__propietario=user)
                else:
                    # Buscar contratos donde el otro participante es inquilino
                    other_user_id = chat.participante2_id if chat.participante1 == user else chat.participante1_id
                    qs = qs.filter(inmueble__propietario=user, inquilino_id=other_user_id)
            except Chat.DoesNotExist:
                return Response([])
        else:
            qs = qs.filter(inmueble__propietario=user)

        contratos = []
        for c in qs:
            contratos.append({
                'id': c.id,
                'inmueble_titulo': c.inmueble.titulo,
                'inmueble_id': c.inmueble.id,
                'inquilino_nombre': c.inquilino.get_full_name(),
                'inquilino_id': c.inquilino.id,
                'tipo_contrato': c.tipo_contrato.nombre if c.tipo_contrato else 'Sin tipo',
                'monto': str(c.monto),
                'estado': c.estado,
                'inicio': str(c.inicio),
                'fin': str(c.fin) if c.fin else None,
            })

        return Response(contratos)


class IsAdminOrStaffUser(permissions.BasePermission):
    """Permiso para usuarios administradores (rol admin o is_staff)."""
    def has_permission(self, request, view):
        return bool(
            request.user and 
            request.user.is_authenticated and 
            (request.user.is_staff or getattr(request.user, 'rol', None) == 'admin')
        )


class ConfiguracionSistemaViewSet(viewsets.ModelViewSet):
    """CRUD para la configuración global del sistema (Porcentaje de Comisión)."""
    from .serializers import ConfiguracionSistemaSerializer
    serializer_class = ConfiguracionSistemaSerializer
    permission_classes = [IsAdminOrStaffUser]

    def get_queryset(self):
        # Aseguramos que siempre exista al menos una configuración al consultar/modificar
        ConfiguracionSistema.get_config()
        return ConfiguracionSistema.objects.all()


class ReportesAPIView(APIView):
    """API para obtener reportes y métricas dinámicas."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        from .services.reportes_service import obtener_estadisticas_admin, obtener_balance_propietario
        
        filtros = {
            'rango': request.query_params.get('rango'),
            'fecha_inicio': request.query_params.get('fecha_inicio'),
            'fecha_fin': request.query_params.get('fecha_fin'),
            'tipo_contrato': request.query_params.get('tipo_contrato'),
            'inmueble_id': request.query_params.get('inmueble_id'),
            'anio': request.query_params.get('anio'),
            'mes': request.query_params.get('mes'),
            'ciudad': request.query_params.get('ciudad'),
        }

        if (request.user.rol == 'admin' or request.user.is_staff) and request.query_params.get('personal') != 'true':
            # Vista Administrador
            data = obtener_estadisticas_admin(filtros)
            return Response(data)
        else:
            # Vista Propietario
            data = obtener_balance_propietario(request.user, filtros)
            return Response(data)
