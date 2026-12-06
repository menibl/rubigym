/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { familyMemberSurname, missingFamilyMemberFields } from '../utils/familyMemberForm';
import { User, UserRole, MembershipType, MembershipStatus, Gender, DiscountCode } from '../types';
import { X, Check, Lock, User as UserIcon, Phone, Calendar, Users, Plus, Key, ShieldCheck, Trash2, Edit3, Tag, DollarSign, Percent, Bell, BellRing, Camera } from 'lucide-react';
import { HealthDeclarationForm, HealthDeclarationResult } from './HealthDeclarationForm';
import { AdminMedicalCertificate } from './AdminMedicalCertificate';
import { medicalRecords } from '../../shared/medical-certificate.js';
import { createHealthDeclarationRecord } from '../data/healthDeclarationRecords';
import { sendPushTest, syncServerPushSubscription } from '../data/clubServer';

import { prepareProfileImage } from '../utils/profileImage';
import {StagingChatForm,StagingFamilySettingsSurface,StagingFamilySetup,stagingLogicEnabled} from '../prototype/StagingLogicChat';
import {FamilyMemberAdded} from '../prototype/FamilyMemberAdded';

interface UserSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User;
  onUpdateUser: (updatedUser: User) => void;
  allUsers: User[];
  onUpdateAllUsers?: (updatedUsers: User[]) => void;
  onCreateFamilyMember?: (user: User) => Promise<void>;
  discountCodes?: DiscountCode[];
  onUpdateDiscountCodes?: (discountCodes: DiscountCode[]) => void;
  isAdminMode?: boolean; // If opened from admin panel to edit another user
  initialSection?: 'profile' | 'health' | 'family' | 'family-add';
  onOpenFamilyPurchase?: () => void;
  onMedicalCertificateSubmitted?: (fileName?: string) => void;
}

export const UserSettingsModal: React.FC<UserSettingsModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  onUpdateUser,
  allUsers,
  onUpdateAllUsers,
  onCreateFamilyMember,
  discountCodes = [],
  onUpdateDiscountCodes,
  isAdminMode = false,
  initialSection = 'profile',
  onOpenFamilyPurchase,
  onMedicalCertificateSubmitted
}) => {
  const [activeTab, setActiveTab] = useState<'profile' | 'family'>('profile');
  const [showHealthDeclaration, setShowHealthDeclaration] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Form states
  const [name, setName] = useState(currentUser.name || '');
  const [username, setUsername] = useState(currentUser.username || currentUser.name || '');
  const [password, setPassword] = useState(currentUser.password || '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [phone, setPhone] = useState(currentUser.phone || '');
  const [birthDate, setBirthDate] = useState(currentUser.birthDate || '');
  const [profileImage, setProfileImage] = useState(currentUser.imageUrl || '');
  const [profileImageProcessing, setProfileImageProcessing] = useState(false);
  const [role, setRole] = useState<UserRole>(currentUser.role || UserRole.TRAINEE);
  const [pushEnabled, setPushEnabled] = useState(Boolean(currentUser.pushNotificationsEnabled));
  const [workoutRemindersEnabled, setWorkoutRemindersEnabled] = useState(Boolean(currentUser.workoutRemindersEnabled));
  const [managerPushEnabled, setManagerPushEnabled] = useState(Boolean(currentUser.managerPushNotificationsEnabled));

  // Family Setup / Upgrade
  const [isFamilyPayer, setIsFamilyPayer] = useState(currentUser.isFamilyPayer || false);
  const [familyName, setFamilyName] = useState(currentUser.familyName || '');
  const [familyQuota, setFamilyQuota] = useState(currentUser.familyMembersCount || 3);

  // Add sub-family member form inside family tab
  const [showAddSubMember, setShowAddSubMember] = useState(false);
  const [subFirstName, setSubFirstName] = useState('');
  const [subLastName, setSubLastName] = useState(() => familyMemberSurname(currentUser, allUsers));
  const subName = `${subFirstName.trim()} ${subLastName.trim()}`.trim();
  const [subSurnameEdited, setSubSurnameEdited] = useState(false);
  useEffect(() => {
    if (!subSurnameEdited) setSubLastName(familyMemberSurname(currentUser, allUsers));
  }, [currentUser, allUsers, subSurnameEdited]);
  const [subUsername, setSubUsername] = useState('');
  const [subEmail, setSubEmail] = useState(currentUser.email || '');
  const [subPassword, setSubPassword] = useState('');
  const [subPhone, setSubPhone] = useState('');
  const [subBirthDate, setSubBirthDate] = useState('');
  const [subGender, setSubGender] = useState<Gender>(Gender.MALE);
  const [subHealthApproved, setSubHealthApproved] = useState(false);
  const [subHealthDeclaration, setSubHealthDeclaration] = useState<HealthDeclarationResult | null>(null);
  const [showSubHealthForm, setShowSubHealthForm] = useState(false);
  const [subAgreementApproved, setSubAgreementApproved] = useState(false);
  const [subAccountPending, setSubAccountPending] = useState(false);
  const [addedFamilyMember, setAddedFamilyMember] = useState<{id:string;name:string}|null>(null);
  const [familyAddSequence, setFamilyAddSequence] = useState(0);
  const familyChatOpening = useRef('');

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialSection === 'family' || initialSection === 'family-add' ? 'family' : 'profile');
      setShowHealthDeclaration(initialSection === 'health');
      setName(currentUser.name || '');
      setUsername(currentUser.username || currentUser.name || '');
      setPassword(currentUser.password || '');
      setNewPassword('');
      setConfirmNewPassword('');
      setPhone(currentUser.phone || '');
      setBirthDate(currentUser.birthDate || '');
      setProfileImage(currentUser.imageUrl || '');
      setProfileImageProcessing(false);
      setRole(currentUser.role || UserRole.TRAINEE);
      setSubEmail(currentUser.email || '');
      setPushEnabled(Boolean(currentUser.pushNotificationsEnabled));
      setWorkoutRemindersEnabled(Boolean(currentUser.workoutRemindersEnabled));
      setManagerPushEnabled(Boolean(currentUser.managerPushNotificationsEnabled));
      setIsFamilyPayer(currentUser.isFamilyPayer || false);
      setFamilyName(currentUser.familyName || '');
      setFamilyQuota(currentUser.familyMembersCount || 3);
      setMsg(null);
      // A server refresh after creation is not a new request to open question 1.
      const openingKey=JSON.stringify([currentUser.id,initialSection,isAdminMode]);
      if (!stagingLogicEnabled() || isAdminMode || familyChatOpening.current!==openingKey) {
        familyChatOpening.current=openingKey;
        setAddedFamilyMember(null);
        setFamilyAddSequence(0);
        setShowAddSubMember(initialSection === 'family-add' && Boolean(currentUser.familyId) && Boolean(currentUser.isFamilyPayer || isAdminMode));
      }
    } else {
      familyChatOpening.current='';
    }
  }, [isOpen, currentUser, initialSection, isAdminMode]);

  if (!isOpen) return null;

  // Family members list
  const currentFamilyId = currentUser.familyId;
  const familyMembersList = currentFamilyId
    ? [currentUser, ...allUsers.filter(u => u.id !== currentUser.id && u.familyId === currentFamilyId)]
    : [];
  const canManageFamily = Boolean(currentUser.isFamilyPayer || isAdminMode);

  // Remove a family member
  const handleRemoveFamilyMember = (memberId: string) => {
    if (onUpdateAllUsers) {
      const targetUser = allUsers.find(u => u.id === memberId);
      if (!targetUser) return;
      if (targetUser.isFamilyPayer) {
        alert('לא ניתן להסיר את המשלם הראשי של המשפחה. בטל את החשבון המשפחתי תחילה.');
        return;
      }
      const updated = allUsers.filter(u => u.id !== memberId);
      onUpdateAllUsers(updated);
      setMsg({ type: 'success', text: `בן המשפחה ${targetUser.name} הוסר מהחשבון המשפחתי.` });
    }
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (profileImageProcessing) {
      setMsg({ type: 'error', text: 'התמונה עדיין בהכנה. ניתן לשמור מיד בסיום העיבוד.' });
      return;
    }
    setMsg(null);

    if (!name.trim()) {
      setMsg({ type: 'error', text: 'אנא הזן שם מלא' });
      return;
    }
    if (!username.trim()) {
      setMsg({ type: 'error', text: 'אנא הזן שם משתמש' });
      return;
    }

    if (newPassword) {
      if (newPassword.length < 8) {
        setMsg({ type: 'error', text: 'הסיסמה החדשה חייבת להכיל לפחות 8 תווים' });
        return;
      }
      if (newPassword !== confirmNewPassword) {
        setMsg({ type: 'error', text: 'אימות הסיסמה החדשה אינו תואם' });
        return;
      }
    }

    // Check username uniqueness if changed
    const usernameTaken = allUsers.some(
      u => u.id !== currentUser.id && u.username?.toLowerCase() === username.trim().toLowerCase()
    );
    if (usernameTaken) {
      setMsg({ type: 'error', text: 'שם משתמש זה כבר קיים במערכת, בחר שם אחר' });
      return;
    }

    const updated: User = {
      ...currentUser,
      name: name.trim(),
      username: username.trim(),
      password: newPassword ? newPassword : password,
      phone: phone.trim(),
      birthDate: birthDate,
      imageUrl: profileImage || currentUser.imageUrl,
      role: role,
      pushNotificationsEnabled: pushEnabled,
      workoutRemindersEnabled: pushEnabled && workoutRemindersEnabled,
      managerPushNotificationsEnabled: role === UserRole.MANAGER && pushEnabled && managerPushEnabled
    };

    onUpdateUser(updated);

    // If allUsers callback is present, update in list as well
    if (onUpdateAllUsers) {
      const { password: _credential, ...safeUpdated } = updated;
      onUpdateAllUsers(allUsers.map(u => u.id === updated.id ? safeUpdated as User : u));
    }

    onClose();
  };

  const handleProfileImageChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setMsg({ type: 'error', text: 'יש לבחור קובץ תמונה בלבד.' });
      return;
    }

    setProfileImageProcessing(true);
    setMsg({ type: 'success', text: 'מכין את התמונה לשמירה…' });
    try {
      setProfileImage(await prepareProfileImage(file));
      setMsg({ type: 'success', text: 'התמונה הוקטנה והוכנה לשמירה. לחץ על שמור שינויים.' });
    } catch {
      setMsg({ type: 'error', text: 'לא ניתן לעבד את התמונה. נסה תמונת JPG או PNG אחרת.' });
    } finally {
      setProfileImageProcessing(false);
      event.target.value = '';
    }
  };

  const handlePushToggle = async (enabled: boolean) => {
    if (!enabled) {
      setPushEnabled(false);
      setWorkoutRemindersEnabled(false);
      setManagerPushEnabled(false);
      return;
    }

    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      setMsg({ type: 'error', text: 'המכשיר או הדפדפן אינם תומכים בהתראות PUSH. ב־iPhone יש להתקין תחילה את האפליקציה במסך הבית.' });
      return;
    }

    if (Notification.permission === 'default') {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setMsg({ type: 'error', text: 'לא ניתן להפעיל PUSH ללא אישור התראות בדפדפן.' });
        return;
      }
    }
    if (Notification.permission === 'denied') {
      setMsg({ type: 'error', text: 'ההתראות חסומות בדפדפן. יש לאפשר אותן בהגדרות האתר.' });
      return;
    }
    setPushEnabled(true);
  };

  const handlePushTest = async () => {
    try {
      const subscription = await syncServerPushSubscription(true);
      if (!subscription.supported || !subscription.subscribed) {
        setMsg({ type: 'error', text: 'לא ניתן לרשום את המכשיר להתראות. ודא שהאפליקציה מותקנת ושהרשאת ההתראות פעילה.' });
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const currentSubscription = await registration.pushManager.getSubscription();
      if (!currentSubscription || currentSubscription.endpoint !== subscription.endpoint) {
        setMsg({ type: 'error', text: 'לא ניתן לזהות את המכשיר הנוכחי לצורך בדיקת ההתראה.' });
        return;
      }
      const result = await sendPushTest(currentSubscription);
      setMsg(result.sent > 0
        ? { type: 'success', text: 'התראת בדיקה נשלחה למכשיר.' }
        : { type: 'error', text: 'המכשיר נרשם, אך לא ניתן היה למסור אליו את התראת הבדיקה.' });
    } catch {
      setMsg({ type: 'error', text: 'שירות ה־PUSH עדיין אינו מוגדר בשרת או שהמכשיר חסם את ההתראה.' });
    }
  };

  const handleRenewHealthDeclaration = (result: HealthDeclarationResult) => {
    const record = createHealthDeclarationRecord({
      signed: result.signed,
      answers: result.answers,
      requiresMedicalCertificate: result.requiresMedicalCertificate,
      medicalCertificateApproved: false,
      parentConsent: result.parentConsent,
      parentName: result.parentName,
      parentIdNumber: result.parentIdNumber,
      signatureName: result.signatureName,
      medicalCertificateFileName: result.medicalCertificateFileName,
      medicalCertificateDataUrl: result.medicalCertificateDataUrl
    });
    const updated: User = {
      ...currentUser,
      healthDeclarationSigned: result.signed,
      healthDeclarationDate: new Date().toISOString().split('T')[0],
      healthDeclarationAnswers: result.answers,
      healthDeclarationRequiresMedicalCertificate: result.requiresMedicalCertificate,
      healthDeclarationMedicalCertificateApproved: false,
      healthDeclarationParentConsent: result.parentConsent,
      healthDeclarationParentName: result.parentName,
      healthDeclarationParentIdNumber: result.parentIdNumber,
      healthDeclarationSignatureName: result.signatureName,
      healthDeclarationMedicalCertificateFileName: result.medicalCertificateFileName,
      healthDeclarationMedicalCertificateDataUrl: result.medicalCertificateDataUrl,
      healthDeclarationHistory: [record, ...(currentUser.healthDeclarationHistory || [])]
    };
    onUpdateUser(updated);
    if (onUpdateAllUsers) {
      onUpdateAllUsers(allUsers.map(user => user.id === updated.id ? updated : user));
    }
    setShowHealthDeclaration(false);
    if (result.requiresMedicalCertificate) onMedicalCertificateSubmitted?.(result.medicalCertificateFileName);
    setMsg(!result.requiresMedicalCertificate
      ? { type: 'success', text: 'הצהרת הבריאות נחתמה מחדש ותוקפה הוארך בשנה.' }
      : { type: 'error', text: 'השאלון נשמר. נדרשת תעודה רפואית ואישור המועדון לפני כניסה לאימונים.' });
  };

  const handleEnableFamilyAccount = () => {
    if (!familyName.trim()) {
      setMsg({ type: 'error', text: 'אנא הזן שם למשפחה' });
      return;
    }
    if (!onOpenFamilyPurchase) {
      setMsg({ type: 'error', text: 'רכישת מסלול משפחתי מתבצעת מתוך חשבון המתאמן המשלם.' });
      return;
    }

    setShowAddSubMember(true);
    if (!subEmail) setSubEmail(currentUser.email || '');
  };

  const handleAddFamilyMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (subAccountPending) return;
    const normalizedEmail = subEmail.trim().toLowerCase();
    const missing = missingFamilyMemberFields({ firstName: subFirstName, lastName: subLastName,
      username: subUsername, email: subEmail, password: subPassword, birthDate: subBirthDate,
      healthApproved: subHealthApproved, agreementApproved: subAgreementApproved });
    if (missing.length) {
      setMsg({ type: 'error', text: `להשלמת הוספת בן המשפחה חסרים: ${missing.join(', ')}.` });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setMsg({ type: 'error', text: 'יש להזין כתובת אימייל תקינה עבור בן המשפחה' });
      return;
    }
    if (subPassword.trim().length < 8) {
      setMsg({ type: 'error', text: 'הסיסמה לבן המשפחה חייבת להכיל לפחות 8 תווים' });
      return;
    }

    if (allUsers.some(u => String(u.username || '').trim().toLowerCase() === subUsername.trim().toLowerCase())) {
      setMsg({ type: 'error', text: 'שם המשתמש להתחברות כבר תפוס. יש לבחור שם משתמש אחר לבן המשפחה.' });
      return;
    }
    if (allUsers.some(u => u.id !== currentUser.id && u.role !== UserRole.CALENDAR_VIEWER && String(u.email || '').trim().toLowerCase() === normalizedEmail && (!currentUser.familyId || u.familyId !== currentUser.familyId))) {
      setMsg({ type: 'error', text: 'כתובת האימייל שייכת לחשבון שאינו במשפחה. יש להזין כתובת אחרת.' });
      return;
    }
    const birth = new Date(subBirthDate);
    const today = new Date();
    if (!Number.isFinite(birth.getTime()) || birth > today) {
      setMsg({ type: 'error', text: 'תאריך הלידה של בן המשפחה אינו תקין או נמצא בעתיד.' });
      return;
    }
    let subAge = today.getFullYear() - birth.getFullYear();
    if (
      today.getMonth() < birth.getMonth() ||
      (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())
    ) subAge -= 1;

    const newSubUser: User = {
      id: `user-fam-${Date.now()}`,
      name: subName.trim(),
      username: subUsername.trim(),
      password: subPassword.trim(),
      email: normalizedEmail,
      phone: subPhone.trim(),
      role: UserRole.TRAINEE,
      gender: subGender,
      age: Math.max(0, subAge),
      birthDate: subBirthDate,
      healthDeclarationSigned: subHealthDeclaration?.signed ?? false,
      healthDeclarationDate: new Date().toISOString().split('T')[0],
      healthDeclarationAnswers: subHealthDeclaration?.answers,
      healthDeclarationRequiresMedicalCertificate: subHealthDeclaration?.requiresMedicalCertificate,
      healthDeclarationMedicalCertificateApproved: false,
      healthDeclarationParentConsent: subHealthDeclaration?.parentConsent,
      healthDeclarationParentName: subHealthDeclaration?.parentName,
      healthDeclarationParentIdNumber: subHealthDeclaration?.parentIdNumber,
      healthDeclarationSignatureName: subHealthDeclaration?.signatureName,
      healthDeclarationMedicalCertificateFileName: subHealthDeclaration?.medicalCertificateFileName,
      healthDeclarationMedicalCertificateDataUrl: subHealthDeclaration?.medicalCertificateDataUrl,
      healthDeclarationHistory: [createHealthDeclarationRecord({
        signed: subHealthDeclaration?.signed ?? false,
        answers: subHealthDeclaration?.answers,
        requiresMedicalCertificate: subHealthDeclaration?.requiresMedicalCertificate,
        medicalCertificateApproved: false,
        parentConsent: subHealthDeclaration?.parentConsent,
        parentName: subHealthDeclaration?.parentName,
        parentIdNumber: subHealthDeclaration?.parentIdNumber,
        signatureName: subHealthDeclaration?.signatureName,
        medicalCertificateFileName: subHealthDeclaration?.medicalCertificateFileName,
        medicalCertificateDataUrl: subHealthDeclaration?.medicalCertificateDataUrl
      })],
      clubAgreementSigned: true,
      clubAgreementDate: new Date().toISOString().split('T')[0],
      membershipType: undefined,
      membershipStatus: MembershipStatus.DEBT,
      membershipExpiry: new Date().toISOString().slice(0, 10),
      familyPaymentPending: true,
      priorityScore: 100,
      imageUrl: subGender === Gender.FEMALE
        ? 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80'
        : 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
      familyId: currentUser.familyId || `fam-${currentUser.id}`,
      familyName: currentUser.familyName || familyName.trim(),
      isFamilyPayer: false,
      familyPayerId: currentUser.id
    };

    if (!onCreateFamilyMember) {
      setMsg({ type: 'error', text: 'שירות פתיחת חשבון משפחתי אינו זמין כרגע.' });
      return;
    }
    setSubAccountPending(true);
    try {
      await onCreateFamilyMember(newSubUser);
    } catch (error) {
      setMsg({ type: 'error', text: error instanceof Error ? error.message : 'לא ניתן היה ליצור את חשבון בן המשפחה.' });
      setSubAccountPending(false);
      return;
    }

    setShowAddSubMember(false);
    setSubFirstName('');
    setSubLastName(familyMemberSurname(currentUser, allUsers));
    setSubSurnameEdited(false);
    setSubUsername('');
    setSubEmail('');
    setSubPassword('');
    setSubPhone('');
    setSubBirthDate('');
    setSubHealthApproved(false);
    setSubHealthDeclaration(null);
    setShowSubHealthForm(false);
    setSubAgreementApproved(false);
    setSubAccountPending(false);
    setMsg({ type: 'success', text: `בן המשפחה ${newSubUser.name} נוסף בהצלחה!` });
    if (stagingLogicEnabled() && !isAdminMode) {
      try { sessionStorage.removeItem(`baly-staging-question:family-add:${currentUser.id}:${familyAddSequence}`); } catch { /* UI progress is optional. */ }
      setAddedFamilyMember({id:newSubUser.id,name:newSubUser.name});
    }
  };

  const stagingFamily=stagingLogicEnabled() && activeTab==='family' && !isAdminMode;
  return (
    <StagingFamilySettingsSurface enabled={stagingFamily} onExit={onClose} className="user-settings-modal fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/70 p-2 backdrop-blur-sm sm:items-center sm:p-4 dir-rtl">
      <div className="user-settings-dialog my-1 max-h-[calc(100dvh-0.5rem)] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-100 bg-white shadow-2xl animate-in fade-in zoom-in-95 duration-200 sm:my-8 sm:max-h-[calc(100dvh-2rem)]">
        
        {/* Header */}
        <div data-chat-settings-header className="sticky top-0 z-20 bg-slate-900 p-5 text-white relative flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="bg-emerald-500/20 text-emerald-400 p-2 rounded-xl border border-emerald-500/30">
              <UserIcon size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold">
                {isAdminMode ? `עריכת משתמש: ${currentUser.name}` : 'הגדרות חשבון ועדכון פרטים'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                שם משתמש: <span className="font-mono text-emerald-400">{currentUser.username || currentUser.name}</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-full hover:bg-white/10 transition cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Tabs */}
        <div data-chat-settings-tabs className="flex border-b border-slate-200 bg-slate-50 text-xs font-bold">
          <button
            onClick={() => setActiveTab('profile')}
            className={`flex-1 py-3 text-center border-b-2 transition flex items-center justify-center gap-2 cursor-pointer ${
              activeTab === 'profile'
                ? 'border-emerald-600 text-emerald-700 bg-white'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Edit3 size={15} />
            פרטים אישיים וסיסמה
          </button>
          <button
            onClick={() => setActiveTab('family')}
            className={`flex-1 py-3 text-center border-b-2 transition flex items-center justify-center gap-2 cursor-pointer ${
              activeTab === 'family'
                ? 'border-indigo-600 text-indigo-700 bg-white'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users size={15} />
            הגדרות משפחה ({familyMembersList.length})
          </button>
        </div>

        {msg && (
          <div role={msg.type === 'error' ? 'alert' : 'status'} className={`mx-5 mt-4 p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
            msg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}>
            {msg.type === 'success' ? <Check size={16} /> : <X size={16} />}
            <span>{msg.text}</span>
          </div>
        )}

        <div data-chat-settings-body className="p-6">
          {activeTab === 'profile' && (
            <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <img
                  src={profileImage || currentUser.imageUrl}
                  alt={`תמונת הפרופיל של ${name || currentUser.name}`}
                  className="h-24 w-24 rounded-full border-2 border-emerald-500 object-cover shadow-md"
                />
                <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 font-bold text-white transition hover:bg-emerald-700">
                  <Camera size={16} />
                  החלפת תמונת פרופיל
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={handleProfileImageChange}
                    disabled={profileImageProcessing}
                  />
                </label>
                <span className="text-[10px] text-slate-500">
                  {profileImageProcessing ? 'מקטין ומכין את התמונה…' : 'אפשר לבחור תמונה גדולה — היא תוקטן אוטומטית לפני השמירה'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">שם מלא *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">שם משתמש להתחברות *</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">טלפון</label>

                  <div className="relative">
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none pl-8"
                    />
                    <Phone size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">תאריך לידה</label>
                  <div className="relative">
                    <input
                      type="date"
                      value={birthDate}
                      onChange={(e) => setBirthDate(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none pl-8"
                    />
                    <Calendar size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                  </div>
                </div>
              </div>

              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 space-y-2">
                <div className="font-bold text-emerald-950 flex items-center gap-1.5">
                  <ShieldCheck size={15} />
                  הצהרת בריאות שנתית
                </div>
                <p className="text-[11px] text-emerald-800">
                  חתימה אחרונה: {currentUser.healthDeclarationDate || 'לא נחתמה'}. הצהרה חסרה או ישנה משנה חוסמת הרשמה לכל אימון.
                </p>
                {!isAdminMode && <button
                  type="button"
                  onClick={() => setShowHealthDeclaration(current => !current)}
                  className="px-3 py-2 rounded-lg bg-emerald-700 text-white font-bold text-[11px]"
                >
                  חתימה מחדש על הצהרת הבריאות
                </button>}
                {!isAdminMode && showHealthDeclaration && (
                  <div className="mt-3 rounded-2xl bg-slate-950 p-4">
                    <HealthDeclarationForm
                      fullName={currentUser.name}
                      age={currentUser.age}
                      onComplete={handleRenewHealthDeclaration}
                    />
                  </div>
                )}
                {isAdminMode && medicalRecords(currentUser)[0] &&
                  <AdminMedicalCertificate user={currentUser} record={medicalRecords(currentUser)[0]} />}
              </div>

              <div className="bg-sky-50 border border-sky-200 rounded-xl p-3 space-y-3">
                <div className="font-bold text-sky-950 flex items-center gap-1.5">
                  <BellRing size={15} />
                  התראות PUSH
                </div>
                <label className="flex items-center justify-between gap-3">
                  <span>הפעלת התראות PUSH במכשיר זה</span>
                  <input type="checkbox" checked={pushEnabled} onChange={event => void handlePushToggle(event.target.checked)} />
                </label>
                <label className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-1"><Bell size={13} /> תזכורות לפני אימונים</span>
                  <input
                    type="checkbox"
                    checked={workoutRemindersEnabled}
                    disabled={!pushEnabled}
                    onChange={event => setWorkoutRemindersEnabled(event.target.checked)}
                  />
                </label>
                {role === UserRole.MANAGER && (
                  <label className="flex items-center justify-between gap-3">
                    <span>הודעות PUSH כאשר מתקבלת פנייה למנהל</span>
                    <input
                      type="checkbox"
                      checked={managerPushEnabled}
                      disabled={!pushEnabled}
                      onChange={event => setManagerPushEnabled(event.target.checked)}
                    />
                  </label>
                )}
                {!isAdminMode && pushEnabled && (
                  <button
                    type="button"
                    onClick={() => void handlePushTest()}
                    className="w-full rounded-lg bg-sky-700 px-3 py-2 text-[11px] font-bold text-white"
                  >
                    שליחת התראת בדיקה למכשיר
                  </button>
                )}
                <p className="text-[10px] text-sky-700">
                  ניתן להפעיל או לבטל בכל עת. ההתראות מתקבלות גם כשהאפליקציה סגורה לאחר התקנתה ואישור ההרשאה במכשיר.
                </p>
              </div>

              {/* Password update section */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-3 mt-2">
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <Key size={14} className="text-amber-500" />
                  עדכון סיסמה
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">סיסמה חדשה</label>
                    <input
                      type="password"
                      placeholder="השאר ריק כדי לא לשנות"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-600 mb-1">אימות סיסמה חדשה</label>
                    <input
                      type="password"
                      placeholder="אימות סיסמה"
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Admin specific role edit */}
              {isAdminMode && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">תפקיד במערכת (מנהל/מאמן/מתאמן)</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-white"
                  >
                    <option value={UserRole.TRAINEE}>מתאמן (TRAINEE)</option>
                    <option value={UserRole.COACH}>מאמן (COACH)</option>
                    <option value={UserRole.MANAGER}>מנהל / מאמן ראשי (MANAGER)</option>
                  </select>
                </div>
              )}

              <div className="flex justify-end pt-4 border-t border-slate-100">
                <button
                  type="submit"
                  disabled={profileImageProcessing}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:cursor-wait disabled:opacity-60 text-white font-bold px-6 py-2.5 rounded-xl text-xs transition flex items-center gap-2 cursor-pointer shadow-md shadow-emerald-600/20"
                >
                  <Check size={16} />
                  {profileImageProcessing ? 'מכין תמונה…' : 'שמור שינויים'}
                </button>
              </div>
            </form>
          )}

          {activeTab === 'family' && (
            <div className="space-y-4 text-xs">
              {/* If user is not yet family or is payer */}
              {stagingFamily && addedFamilyMember ? (
                <FamilyMemberAdded name={addedFamilyMember.name} canAddMore={familyMembersList.length<6}
                  onAddAnother={()=>{setAddedFamilyMember(null);setFamilyAddSequence(value=>value+1);setSubEmail(currentUser.email || '');setMsg(null);setShowAddSubMember(true);}}
                  onChoosePlans={()=>{onClose();onOpenFamilyPurchase?.();}} />
              ) : currentUser.role === UserRole.TRAINEE || isAdminMode ? (
                <div data-chat-family-container className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-indigo-900 text-sm flex items-center gap-2">
                      <Users size={18} className="text-indigo-600" />
                      {currentUser.familyId ? `ניהול ${currentUser.familyName}` : 'הגדרת חשבון משפחתי'}
                    </div>
                    {currentUser.familyMembersCount && (
                      <span className="bg-indigo-200 text-indigo-900 px-2.5 py-1 rounded-full font-bold text-[11px]">
                        נצלו {familyMembersList.length} מתוך {currentUser.familyMembersCount} מנויים
                      </span>
                    )}
                  </div>

                  {!currentUser.familyId && (!stagingFamily || !showAddSubMember) && (
                    <StagingFamilySetup enabled={stagingFamily} flowKey={`family-setup:${currentUser.id}`} onSubmit={event=>{event.preventDefault();handleEnableFamilyAccount();}} className="space-y-3 pt-2">
                      <p data-chat-context className="text-slate-600">
                        הגדרת חשבון משפחתי מאפשרת לשלם במרוכז עבור מספר מתאמנים ולנהל להם משתמשים עם סיסמה אישית:
                      </p>
                      <div>
                        <label className="block font-bold text-slate-800 mb-1">שם המשפחה (למשל: משפחת כהן)</label>
                        <input
                          type="text"
                          required={stagingFamily}
                          aria-label="שם המשפחה"
                          placeholder="משפחת כהן"
                          value={familyName}
                          onChange={(e) => setFamilyName(e.target.value)}
                          className="w-full px-3 py-2 border rounded-xl bg-white"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-slate-800 mb-1">מספר מנויים בחבילה המשפחתית</label>
                        <select
                          value={familyQuota}
                          aria-label="מספר בני משפחה"
                          onChange={(e) => setFamilyQuota(Number(e.target.value))}
                          className="w-full px-3 py-2 border rounded-xl bg-white"
                        >
                          {[2, 3, 4, 5, 6].map(count => <option key={count} value={count}>{count} מתאמנים — המחיר לפי המסלולים שנבחרו</option>)}
                        </select>
                      </div>
                      <button
                        type={stagingFamily ? 'submit':'button'}
                        onClick={stagingFamily ? undefined:handleEnableFamilyAccount}
                        className={`bg-indigo-600 text-white font-bold px-4 py-2 rounded-xl hover:bg-indigo-700 transition cursor-pointer ${stagingFamily ? 'auth-primary':''}`}
                      >
                        הוספת בן משפחה לפני בחירת מסלול ותשלום
                      </button>
                    </StagingFamilySetup>
                  )}

                  {/* Existing Family Members List */}
                  {(currentUser.familyId || showAddSubMember) && (
                    <div className="space-y-3 pt-2">
                      <div style={stagingFamily && showAddSubMember ? {display:'none'}:undefined} className="flex justify-between items-center">
                        <span className="font-bold text-slate-800">רשימת משתמשי המשפחה:</span>
                        {canManageFamily && familyMembersList.length < 6 && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowAddSubMember(current => !current);
                              if (!showAddSubMember && !subEmail) setSubEmail(currentUser.email || '');
                            }}
                            className="bg-indigo-600 text-white font-bold px-3 py-1.5 rounded-lg text-[11px] hover:bg-indigo-700 transition flex items-center gap-1 cursor-pointer"
                          >
                            <Plus size={14} />
                            הוסף בן משפחה
                          </button>
                        )}
                      </div>

                      {/* Add sub member inline form */}
                      {showAddSubMember && (
                        <StagingChatForm flowKey={`family-add:${currentUser.id}:${familyAddSequence}`} chatEnabled={stagingFamily} noValidate onSubmit={handleAddFamilyMember} className="p-3 bg-white border border-indigo-200 rounded-xl space-y-2.5">
                          <div data-chat-context className="font-bold text-slate-800 text-[11px]">הוספת בן משפחה חדש — המנוי ממתין לתשלום עד לרכישת המסלול:</div>
                          <div data-chat-fields className="grid grid-cols-2 gap-2">
                            <label className="text-xs font-bold">שם פרטי *<input
                              type="text"
                              required
                              autoComplete="given-name"
                              value={subFirstName}
                              onChange={(e) => setSubFirstName(e.target.value)}
                              className="mt-1 w-full p-2 border rounded-lg text-xs"
                            /></label>
                            <label className="text-xs font-bold">שם משפחה *<input
                              type="text" required autoComplete="family-name"
                              value={subLastName}
                              onChange={(e) => { setSubLastName(e.target.value); setSubSurnameEdited(true); }}
                              className="mt-1 w-full p-2 border rounded-lg text-xs"
                            /><span className="block mt-1 font-normal">מולא מפרטי המשפחה; ניתן לשנות.</span></label>
                            <label className="text-xs font-bold">שם משתמש להתחברות *<input
                              type="text"
                              required
                              placeholder="שם משתמש להתחברות *"
                              value={subUsername}
                              onChange={(e) => setSubUsername(e.target.value)}
                              autoComplete="username"
                              className="mt-1 w-full p-2 border rounded-lg font-mono text-xs"
                            /></label>
                            <label className="text-xs font-bold">אימייל להתחברות *<input
                              type="email"
                              required
                              placeholder="אימייל להתחברות *"
                              value={subEmail}
                              onChange={(e) => setSubEmail(e.target.value)}
                              autoComplete="email"
                              className="mt-1 w-full p-2 border rounded-lg text-xs"
                            /></label>
                            <label className="text-xs font-bold">סיסמה *<input
                              type="password"
                              required
                              placeholder="סיסמה *"
                              value={subPassword}
                              onChange={(e) => setSubPassword(e.target.value)}
                              autoComplete="new-password"
                              className="mt-1 w-full p-2 border rounded-lg font-mono text-xs"
                            /></label>
                            <label className="text-xs font-bold">טלפון<input
                              type="tel"
                              placeholder="טלפון"
                              value={subPhone}
                              onChange={(e) => setSubPhone(e.target.value)}
                              className="mt-1 w-full p-2 border rounded-lg text-xs"
                            /></label>
                          </div>


                          <div data-chat-fields className="grid grid-cols-2 gap-2">
                            <label className="text-[11px] font-bold text-slate-700">
                              תאריך לידה *
                              <input
                                type="date"
                                required
                                value={subBirthDate}
                                onInput={(e) => setSubBirthDate(e.currentTarget.value)}
                                onChange={(e) => setSubBirthDate(e.target.value)}
                                className="mt-1 w-full p-2 border rounded-lg text-xs"
                              />
                            </label>
                            <label className="text-[11px] font-bold text-slate-700">
                              מין
                              <select
                                value={subGender}
                                onChange={(e) => setSubGender(e.target.value as Gender)}
                                className="mt-1 w-full p-2 border rounded-lg text-xs bg-white"
                              >
                                <option value={Gender.MALE}>זכר</option>
                                <option value={Gender.FEMALE}>נקבה</option>
                              </select>
                            </label>
                          </div>

                          <button type="button" onClick={() => setShowSubHealthForm(current => !current)} className={`${stagingFamily ? 'auth-health-launch':''} ${stagingFamily && subHealthApproved ? 'complete':''} w-full rounded-xl border p-3 text-right font-bold ${subHealthApproved ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
                            {subHealthApproved ? '✓ הצהרת הבריאות של בן המשפחה נחתמה' : 'מילוי הצהרת בריאות עבור בן המשפחה'}
                          </button>
                          {showSubHealthForm && (
                            <div data-chat-health className="rounded-2xl bg-slate-950 p-4">
                              <HealthDeclarationForm
                                fullName={subName}
                                age={subBirthDate ? Math.max(0, new Date().getFullYear() - new Date(subBirthDate).getFullYear()) : 0}
                                onComplete={result => {
                                  setSubHealthDeclaration(result);
                                  setSubHealthApproved(result.signed);
                                  if (result.signed) {
                                    setShowSubHealthForm(false);
                                    setMsg({ type: 'success', text: result.requiresMedicalCertificate
                                      ? 'הצהרת בן המשפחה נשמרה. ניתן להמשיך לתשלום; הרשמה לאימונים תיפתח לאחר אישור רפואי של המנהל.'
                                      : 'הצהרת הבריאות של בן המשפחה נשמרה.' });
                                  } else {
                                    setMsg({ type: 'error', text: 'נדרשת תעודה רפואית עבור בן המשפחה לפני הפעלת החשבון.' });
                                  }
                                }}
                              />
                            </div>
                          )}
                          <label className="flex items-start gap-2 text-[11px] text-slate-700">
                            <input type="checkbox" required={stagingFamily} checked={subAgreementApproved} onChange={event => setSubAgreementApproved(event.target.checked)} />
                            <span>אני מאשר/ת וחותם/ת על הסכם ההצטרפות והתקנון עבור בן המשפחה.</span>
                          </label>

                          <div data-chat-submit className="flex justify-end gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setShowAddSubMember(false)}
                              className="px-2.5 py-1 bg-slate-100 rounded-lg text-slate-700 text-xs font-bold"
                            >
                              ביטול
                            </button>
                            <button
                              type="submit"
                              disabled={subAccountPending}
                              className="px-3 py-1 bg-emerald-600 text-white font-bold rounded-lg text-xs disabled:cursor-wait disabled:opacity-60"
                            >
                              {subAccountPending ? 'יוצר חשבון…' : 'אישור והוספה'}
                            </button>
                          </div>
                        </StagingChatForm>
                      )}

                      {/* Family members interactive list with track assignment & deletion */}
                      <div style={stagingFamily && showAddSubMember ? {display:'none'}:undefined} className="space-y-2.5">
                        {familyMembersList.map((m) => (
                          <div key={m.id} className="p-3 bg-white border border-slate-200 rounded-xl space-y-2 shadow-xs">
                            <div className="flex justify-between items-center">
                              <div>
                                <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                                  {m.name}
                                  {m.familyPaymentPending && <span className="mr-2 rounded bg-amber-100 px-2 py-1 text-xs text-amber-900">ממתין לתשלום</span>}
                                  {m.isFamilyPayer && (
                                    <span className="bg-amber-100 text-amber-900 text-[10px] px-2 py-0.5 rounded-md font-bold border border-amber-200">
                                      משלם ראשי
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                                  שם משתמש: <span className="font-bold text-indigo-700">{m.username || m.name}</span> | הסיסמה נשמרת באופן מאובטח ואינה מוצגת
                                </div>
                              </div>

                              {canManageFamily && !m.isFamilyPayer && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveFamilyMember(m.id)}
                                  className="text-rose-500 hover:text-rose-700 p-1.5 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                                  title="הסר בן משפחה"
                                >
                                  <Trash2 size={16} />
                                </button>
                              )}
                            </div>

                          </div>
                        ))}
                      </div>

                      <p className="text-sm text-slate-500">בחירת המסלולים וקוד ההנחה מתבצעים בדף התשלום המשפחתי בלבד.</p>
                      {currentUser.isFamilyPayer && familyMembersList.length > 1 && onOpenFamilyPurchase && <button type="button" disabled={subAccountPending} onClick={() => { onClose(); onOpenFamilyPurchase(); }} className="w-full rounded-xl bg-indigo-600 px-4 py-3 font-bold text-white disabled:opacity-50">חזרה לתשלום</button>}
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 bg-slate-50 border rounded-xl text-center space-y-2">
                  <Users size={24} className="mx-auto text-indigo-500" />
                  <div className="font-bold text-slate-800">משתמש זה מחובר לחשבון המשפחתי: {currentUser.familyName}</div>
                  <p className="text-slate-500 text-[11px]">ניהול החשבון והתשלום מבוצע על ידי המשלם הראשי במשפחה.</p>
                </div>
              )}
            </div>
          )}
        </div>

      </div>
    </StagingFamilySettingsSurface>
  );
};
