import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getAdapter, SERVER_PRESETS, type AdapterKind, type HealthCheckResult } from '../services/api';
import { usePos } from '../state/PosContext';
import { colors, radii, shadows, spacing } from '../theme';

interface ServerConfigModalProps {
  visible: boolean;
  onClose: () => void;
}

export function ServerConfigModal({ visible, onClose }: ServerConfigModalProps) {
  if (!visible) return null;
  return <ServerConfigModalContent onClose={onClose} />;
}

function ServerConfigModalContent({ onClose }: { onClose: () => void }) {
  const { serverConfig, updateServerConfig, tenantConfig, user } = usePos();
  const [urlInput, setUrlInput] = useState(serverConfig.baseUrl);
  const [adapterKind, setAdapterKind] = useState<AdapterKind>(serverConfig.adapterKind);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<HealthCheckResult | null>(null);
  const [saving, setSaving] = useState(false);

  const handleTestConnectivity = async () => {
    setTesting(true);
    try {
      const result = await getAdapter(adapterKind).checkHealth(urlInput);
      setTestResult(result);
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!urlInput.trim()) return;
    setSaving(true);
    try {
      await updateServerConfig({
        baseUrl: urlInput.trim().replace(/\/+$/, ''),
        adapterKind,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>Server & Tenant Configuration</Text>
              <Text style={styles.subtitle}>Connect to any MaitreD or custom POS backend</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            {tenantConfig ? (
              <View style={styles.activeTenantCard}>
                <View style={styles.rowBetween}>
                  <Text style={styles.activeBadge}>ACTIVE TENANT</Text>
                  <Text style={styles.tenantIdText}>ID: {tenantConfig.id}</Text>
                </View>
                <Text style={styles.tenantName}>{tenantConfig.name}</Text>
                {tenantConfig.branchName ? (
                  <Text style={styles.tenantMeta}>{tenantConfig.branchName}</Text>
                ) : null}
                <Text style={styles.tenantMeta}>
                  Currency: {tenantConfig.currencySymbol} • Tax-Free Billing
                </Text>
                {user ? (
                  <Text style={styles.tenantMeta}>
                    Signed in as {user.name} ({user.role})
                  </Text>
                ) : null}
              </View>
            ) : null}

            <Text style={styles.sectionLabel}>Preset Servers</Text>
            <View style={styles.presetList}>
              {SERVER_PRESETS.map((preset) => {
                const selected =
                  urlInput.trim().replace(/\/+$/, '') === preset.url && adapterKind === preset.adapterKind;
                return (
                  <Pressable
                    key={preset.id}
                    onPress={() => {
                      setUrlInput(preset.url);
                      setAdapterKind(preset.adapterKind);
                      setTestResult(null);
                    }}
                    style={[styles.presetCard, selected && styles.presetCardActive]}
                  >
                    <View style={styles.rowBetween}>
                      <Text style={styles.presetLabel}>{preset.label}</Text>
                      <Text style={styles.adapterPill}>{preset.adapterKind.toUpperCase()}</Text>
                    </View>
                    <Text style={styles.presetUrl}>{preset.url}</Text>
                    <Text style={styles.presetDesc}>{preset.description}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.sectionLabel}>Backend Adapter</Text>
            <View style={styles.adapterRow}>
              {(['maitred', 'generic'] as const).map((kind) => {
                const active = adapterKind === kind;
                return (
                  <Pressable
                    key={kind}
                    onPress={() => {
                      setAdapterKind(kind);
                      setTestResult(null);
                    }}
                    style={[styles.adapterOption, active && styles.adapterOptionActive]}
                  >
                    <Text style={[styles.adapterOptionText, active && styles.adapterOptionTextActive]}>
                      {kind === 'maitred' ? 'MaitreD FastAPI' : 'Generic 13-Endpoint REST'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.sectionLabel}>Backend API Base URL</Text>
            <TextInput
              style={styles.input}
              value={urlInput}
              onChangeText={(text) => {
                setUrlInput(text);
                setTestResult(null);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="https://api.your-hotel-domain.com"
              placeholderTextColor={colors.textMuted}
            />

            <Pressable
              style={[styles.testBtn, testing && styles.btnDisabled]}
              onPress={handleTestConnectivity}
              disabled={testing}
            >
              {testing ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons name="pulse-outline" size={18} color={colors.primary} />
              )}
              <Text style={styles.testBtnText}>
                {testing ? 'Testing connectivity...' : 'Test Connectivity & Load Outlets'}
              </Text>
            </Pressable>

            {testResult ? (
              <View
                style={[
                  styles.resultCard,
                  testResult.ok ? styles.resultSuccess : styles.resultError,
                ]}
              >
                <View style={styles.rowStart}>
                  <Ionicons
                    name={testResult.ok ? 'checkmark-circle' : 'alert-circle'}
                    size={18}
                    color={testResult.ok ? colors.success : colors.danger}
                  />
                  <Text
                    style={[
                      styles.resultMessage,
                      { color: testResult.ok ? colors.success : colors.danger },
                    ]}
                  >
                    {testResult.message}
                  </Text>
                </View>

                {testResult.tenants.length > 0 ? (
                  <View style={styles.tenantsList}>
                    <Text style={styles.tenantsHeader}>
                      Discovered Outlets ({testResult.tenants.length}):
                    </Text>
                    {testResult.tenants.map((t, idx) => (
                      <Text key={`${t.id}-${idx}`} style={styles.tenantItem}>
                        • #{t.id} {t.name}
                        {t.branchName ? ` — ${t.branchName}` : ''}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <Pressable style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </Pressable>
            <Pressable
              style={[styles.saveBtn, (saving || !urlInput.trim()) && styles.btnDisabled]}
              onPress={handleSave}
              disabled={saving || !urlInput.trim()}
            >
              <Text style={styles.saveBtnText}>{saving ? 'Saving...' : 'Save Configuration'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    maxHeight: '90%',
    ...shadows.modal,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  subtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 2,
  },
  closeBtn: {
    padding: spacing.xs,
  },
  body: {
    paddingHorizontal: spacing.xl,
  },
  bodyContent: {
    paddingVertical: spacing.lg,
    gap: spacing.md,
  },
  activeTenantCard: {
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    borderRadius: radii.lg,
    padding: spacing.md,
    gap: 4,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rowStart: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  activeBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primaryDark,
    letterSpacing: 0.6,
  },
  tenantIdText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  tenantName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  tenantMeta: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  presetList: {
    gap: spacing.sm,
  },
  presetCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    backgroundColor: colors.background,
    gap: 2,
  },
  presetCardActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryTint,
  },
  presetLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  adapterPill: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.primaryDark,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.pill,
  },
  presetUrl: {
    fontSize: 12,
    color: colors.primary,
    fontWeight: '500',
  },
  presetDesc: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  adapterRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  adapterOption: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
  },
  adapterOptionActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryTint,
  },
  adapterOptionText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  adapterOptionTextActive: {
    color: colors.primaryDark,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: 14,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
  },
  testBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    backgroundColor: colors.primaryTint,
  },
  testBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  resultCard: {
    borderRadius: radii.md,
    padding: spacing.md,
    borderWidth: 1,
    gap: spacing.sm,
  },
  resultSuccess: {
    backgroundColor: colors.successLight,
    borderColor: '#86EFAC',
  },
  resultError: {
    backgroundColor: colors.dangerLight,
    borderColor: '#FCA5A5',
  },
  resultMessage: {
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  tenantsList: {
    gap: 3,
    paddingTop: 4,
  },
  tenantsHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  tenantItem: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  footer: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  saveBtn: {
    flex: 2,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
  },
  saveBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textInverse,
  },
  btnDisabled: {
    opacity: 0.6,
  },
});
