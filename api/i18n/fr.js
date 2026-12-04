// WARN: do not use underscore in keys, it is used as delimiter when reading
// messages from environment variables

export default {
  root: {
    title: 'Simple Directory',
    description: 'Gestion simplifiée de vos utilisateurs et de vos organisations dans une architecture moderne orientée Web.'
  },
  common: {
    manageNotifications: 'Gérer les notifications',
    home: 'Accueil',
    logLink: 'Se connecter / s\'inscrire',
    logout: 'Se déconnecter',
    login: 'Se connecter',
    signin: 'Créer un compte',
    activateAdminMode: 'Activer le mode admin',
    deactivateAdminMode: 'Désactiver le mode admin',
    documentation: 'Documentation',
    administration: 'Administration',
    myAccount: 'Informations personnelles',
    myOrganizations: 'Vos organisations',
    organization: 'Organisation',
    organizations: 'Organisations',
    organizationName: 'Nom de l\'organisation',
    user: 'Utilisateur',
    users: 'Utilisateurs',
    createOrganization: 'Créer une organisation',
    dashboard: 'Tableau de bord',
    description: 'Description',
    id: 'Identifiant',
    name: 'Nom',
    save: 'Enregistrer',
    send: 'Envoyer',
    load: 'Charger',
    active: 'Actif',
    inactive: 'Inactif',
    members: 'Membres',
    orgStorageMembers: 'Membres dans le stockage secondaire',
    role: 'Rôle',
    search: 'Rechercher',
    noResult: 'Aucun résultat',
    confirmOk: 'OK',
    confirmCancel: 'Annuler',
    confirmTitle: 'Souhaitez-vous confirmer cette opération ?',
    firstName: 'Prénom',
    lastName: 'Nom de famille',
    email: 'Adresse email',
    modificationOk: 'Votre modification a été appliquée.',
    invitations: 'Invitations',
    accept: 'Accepter',
    reject: 'Rejeter',
    confirmDeleteTitle: 'Supprimer {name}',
    confirmDeleteMsg: 'Êtes-vous sûr de vouloir supprimer cette ressource ? Attention : les données ne pourront pas être récupérées.',
    editTitle: 'Modifier {name}',
    seeTitle: 'Voir {name}',
    loggedAt: 'Dernière connexion',
    createdAt: 'Créé le',
    createdPhrase: 'Créé par {name} le {date}',
    host: 'Site',
    sites: 'Sites',
    updatedAt: 'Mis à jour le',
    maxCreatedOrgs: 'Nombre maximal d\'organisations à créer',
    maxCreatedOrgsShort: 'Nb orga max',
    unlimited: 'illimité',
    nbCreatedOrgs: 'Nombre d\'organisations créées : {count}',
    maxCreatedOrgsValue: 'Nombre maximal d\'organisations à créer : {value}',
    back: 'Retour',
    next: 'Suivant',
    password: 'Mot de passe',
    showPassword: 'Afficher le mot de passe',
    hidePassword: 'Masquer le mot de passe',
    passwordShown: 'Votre mot de passe est visible',
    passwordHidden: 'Votre mot de passe est masqué',
    checkInbox: 'Vérifiez votre boîte mail',
    spamWarning: 'Si vous n\'avez pas reçu d\'email, vérifiez qu\'il n\'a pas été classé automatiquement en tant que spam.',
    validate: 'Valider',
    delete: 'Supprimer',
    department: 'Département',
    noDepartment: 'Aucun département',
    withoutDepartmentLabel: 'Sans {label}',
    departments: 'Départements',
    autoAdmin: 'M\'ajouter automatiquement comme administrateur',
    asAdmin: 'Se connecter en tant que cet utilisateur',
    transfer: 'Transférer vers un autre site',
    delAsAdmin: 'Revenir à ma session administrateur',
    avatar: 'Avatar',
    birthday: 'Anniversaire',
    missingInfo: 'Information manquante',
    '2FA': 'Authentification à 2 facteurs',
    userAccount: 'Compte personnel',
    continue: 'Continuer',
    tooLong: 'Texte trop long',
    required: 'Information obligatoire',
    invalidEmail: 'Adresse email invalide',
    settings: 'paramètres',
    emailConfirmed: 'Création finalisée',
    emailNotConfirmed: 'Création non finalisée',
    noRole: 'aucun rôle',
    downloadCsv: 'Télécharger la liste au format CSV',
    authMode: 'Mode d\'authentification',
    authProviders: 'Fournisseurs d\'identité',
    partners: 'Organisations partenaires',
    contactEmail: 'Email de contact',
    orgName: 'Nom de l\'organisation',
    loginSignin: 'Se connecter / créer un compte',
    sort: 'Tri',
    all: 'tous',
    creationStep: 'Étape de création',
    oauthTokens: 'Jetons OAuth',
    plannedDeletion: 'Suppression programmée',
    plannedDeletionShort: 'Suppr. prog.',
    owner: 'Propriétaire',
    passwordLists: 'Mots de passe',
    adminGlobal: 'Administration générale',
    adminSite: 'Administration de site',
    no: 'Non',
    yes: 'Oui',
    redirectSite: 'Site de redirection',
    manageOrg: 'Gestion de l\'organisation',
    manageDep: 'Gestion du département'
  },
  doc: {
    about: {
      link: 'À propos'
    },
    install: {
      link: 'Installation'
    },
    config: {
      link: 'Configuration',
      i18nKey: 'Clé dans le fichier I18N',
      i18nVar: 'Variable d\'environnement',
      i18nVal: 'Valeur',
      varKey: 'Clé dans le fichier de configuration',
      varName: 'Variable d\'environnement',
      varDesc: 'Description',
      varDefault: 'Valeur par défaut',
      varDescriptions: {
        publicUrl: '<b>IMPORTANT.</b> L\'URL à laquelle le service sera exposé. Par exemple https://koumoul.com/simple-directory',
        admins: '<b>IMPORTANT.</b> La liste des adresses email des administrateurs du service.',
        contact: '<b>IMPORTANT.</b> L\'adresse email de contact pour les utilisateurs du service.',
        theme: {
          logo: 'L\'URL du logo à utiliser pour remplacer le logo par défaut de <i>Simple Directory</i>.',
          dark: 'Rendre sombre l\'apparence de toutes les pages.<br>Notez que les couleurs par défaut sont plus adaptées à un thème clair. Si vous passez en sombre, vous allez devoir également modifier ces couleurs.',
          cssUrl: 'Lien vers une feuille de style pour compléter les variables de personnalisation.<br>ATTENTION : la structure HTML peut varier de manière importante entre deux versions. Maintenir cette feuille de style va vous créer du travail supplémentaire à chaque montée en version.',
          cssText: 'Contenu CSS textuel.<br>ATTENTION : la structure HTML peut varier de manière importante entre deux versions. Maintenir cette feuille de style va vous créer du travail supplémentaire à chaque montée en version.'
        },
        secret: {
          public: '<b>IMPORTANT.</b> Le chemin vers la clé publique de signature RSA. Voir la documentation d\'installation du service.',
          private: '<b>IMPORTANT.</b> Le chemin vers la clé privée de signature RSA. Voir la documentation d\'installation du service.'
        },
        storage: {
          type: `<b>IMPORTANT.</b> Le type de stockage pour la persistance des utilisateurs et des organisations.<br>
Le type « file » par défaut est en lecture seule et est adapté en développement/test ou pour utiliser une collection d'utilisateurs exportée depuis un autre système.<br>
Le type « mongo » dépend d'un accès à une base de données MongoDB : c'est le mode approprié pour la plupart des installations en production.`,
          file: {
            users: 'Uniquement pour storage.type=file. Le chemin du fichier JSON contenant les définitions d\'utilisateurs',
            organizations: 'Uniquement pour storage.type=file. Le chemin du fichier JSON contenant les définitions d\'organisations'
          },
          mongo: {
            url: 'Uniquement pour storage.type=mongo. La chaîne de connexion complète à la base de données MongoDB.'
          }
        },
        mails: {
          transport: '<b>IMPORTANT.</b> Un objet JSON de configuration du transport mail compatible avec la bibliothèque <a href="https://nodemailer.com/smtp/">nodemailer</a>.',
          from: '<b>IMPORTANT.</b> L\'adresse à renseigner comme expéditeur des mails émis par le service.'
        },
        listEntitiesMode: `Permet de restreindre de manière globale l'accès aux listes d'utilisateurs et d'organisations.<br>
Peut valoir 'anonymous', 'authenticated' ou 'admin'.`,
        defaultLoginRedirect: 'Redirection par défaut après connexion. Si elle n\'est pas spécifiée, l\'utilisateur sera redirigé vers son profil.',
        onlyCreateInvited: 'Si vrai, les utilisateurs ne seront pas créés au premier email envoyé. Ils doivent être invités dans une organisation.',
        tosUrl: '<b>IMPORTANT.</b> Une URL vers vos conditions générales d\'utilisation. Si ce paramètre n\'est pas défini ou ne pointe pas vers une page Web correcte, vous risquez de ne pas respecter vos obligations vis-à-vis de vos utilisateurs.'
      }
    },
    use: {
      link: 'Utilisation'
    }
  },
  pages: {
    admin: {
      users: {
        noCreatedOrgsLimit: 'Les utilisateurs peuvent créer un nombre indéfini d\'organisations.',
        createdOrgsLimit: 'Les utilisateurs peuvent créer {defaultMaxCreatedOrgs} organisation par défaut. | Les utilisateurs peuvent créer {defaultMaxCreatedOrgs} organisations par défaut.',
        explainLimit: 'Définissez une valeur pour limiter le nombre d\'organisations que cet utilisateur peut créer. -1 pour un nombre indéterminé. Videz le champ pour retomber sur la valeur par défaut ({defaultMaxCreatedOrgs}).',
        editUserEmailTitle: 'Modifier l\'adresse email de l\'utilisateur {name}',
        editUserEmailText: 'Attention ! L\'email est une clé importante de l\'utilisateur : en modifiant cette information, vous courez le risque d\'insérer une adresse erronée, non fonctionnelle ou incohérente avec d\'autres saisies. Cette fonctionnalité est présentée uniquement aux administrateurs pour débloquer un utilisateur dont la boîte mail devient inaccessible.',
        drop2FATitle: 'Effacer la configuration d\'authentification à 2 facteurs de l\'utilisateur {name}',
        transferTitle: 'Transférer l\'utilisateur {name} vers un autre site',
        transferText: 'L\'utilisateur sera rattaché au site sélectionné. Ses identités SSO sont réinitialisées et il conserve ses appartenances aux organisations. Les comptes super-administrateurs ne peuvent pas être transférés.',
        transferTargetSite: 'Site cible',
        transferMainSite: 'Site principal',
        drop2FAExplain: 'Attention ! Cette opération est réservée au déblocage d\'un utilisateur qui a à la fois perdu son appareil et son code de récupération pour l\'authentification à 2 facteurs. Avant de continuer, il est fortement recommandé de s\'assurer d\'une manière ou d\'une autre de l\'identité de la personne qui fait la demande (contacter un collègue membre d\'une même organisation par exemple).',
      },
      organizations: {
        limitOrganizationTitle: 'Modifier les limites de l\'organisation',
        members: 'membre | membres',
        nbMembers: 'Nombre maximal de membres (0 pour aucune limite)'
      },
      sites: {
        createSite: 'Déclarer un nouveau site',
        loginOnSite: 'Se connecter sur le site',
        colorWarnings: 'Avertissements de contraste',
        mainSite: 'Site principal',
      },
      passwordLists: {
        help1: 'Vous pouvez charger des listes de mots de passe à partir de fichiers CSV. Ces mots de passe trop connus seront alors rejetés si des utilisateurs tentent de les utiliser.',
        help2: 'Vous pouvez trouver des fichiers de listes de mots de passe sur internet, par exemple sur le projet {secLists} ou le projet {richelieu} pour une liste française.',
        newFile: 'Nouveau fichier de mots de passe (un mot de passe par ligne)',
        subtitle: '{state} - {date} - {count} mot de passe | {state} - {date} - {count} mots de passe',
        confirmDelete: 'Supprimer cette liste de mots de passe ?'
      },
      site: {
        title: 'Configuration du site',
        oidcHelp: 'Donnez cette URL de retour de connexion ({url}) au fournisseur d\'identité et définissez les portées « openid », « profile » et « email ».',
        samlHelp: 'Remplissez le champ ci-dessous avec les métadonnées au format XML fournies par le fournisseur d\'identité, puis donnez-lui ce {link} en retour.',
        samlHelpLink: 'lien',
        mainSiteExplanation: 'Ce site correspond au domaine principal de ce service. Son document en base de données ne pilote que la présentation, et seulement pour les catégories listées dans MAIN_SITE_FROM_DB. L\'authentification, les fournisseurs d\'identité et le périmètre des comptes proviennent toujours des variables d\'environnement.'
      }
    },
    contact: {
      title: 'Nous contacter',
      from: 'Votre adresse email',
      subject: 'Sujet',
      text: 'Votre demande',
      sent: 'Votre demande a été envoyée'
    },
    login: {
      title: 'Identifiez-vous',
      emailLabel: 'Adresse email',
      success: 'Vous allez recevoir un email à l\'adresse renseignée qui contiendra un lien. Veuillez ouvrir ce lien pour terminer votre identification.',
      maildevLink: 'Accéder à la boîte mail de développement',
      newPassword: 'Nouveau mot de passe',
      newPassword2: 'Confirmation du nouveau mot de passe',
      changePassword: 'Renouveler le mot de passe',
      changePasswordTooltip: 'En cas d\'oubli de votre mot de passe ou de besoin de modification de celui-ci, renouvelez votre mot de passe.',
      newPasswordMsg: 'Saisissez deux fois le nouveau mot de passe.',
      changePasswordSent: 'Un email vous a été envoyé à l\'adresse {email}. Cet email contient un lien pour modifier le mot de passe associé à votre compte.',
      passwordlessMsg1: 'Pour vous connecter, un email suffit.',
      passwordlessMsg2: 'Envoyer un email de connexion.',
      passwordlessConfirmed: 'Un email vous a été envoyé à l\'adresse {email}. Cet email contient un lien pour vous connecter sur notre plateforme.',
      createUserMsg1: 'Si vous ne vous êtes pas encore connecté à notre plateforme, veuillez créer un compte.',
      createUserMsg2: 'Créer un compte',
      createUserInvit: 'Créez un compte pour accepter l\'invitation dans l\'organisation {name}',
      createUserOrganization: 'Souhaitez-vous créer une organisation ?',
      createUserOrganizationHelp: 'Si vous créez une organisation, vous pourrez inviter d\'autres utilisateurs à vous rejoindre et à partager vos ressources.',
      tosMsg: 'Avant de créer votre compte, veuillez prendre connaissance de <a href="{tosUrl}" target="_blank">nos conditions générales d\'utilisation</a>.',
      tosConfirm: 'Je confirme avoir lu les conditions générales d\'utilisation pour ce site.',
      createUserConfirm: 'Créer le compte',
      createUserConfirmed: 'Un email vous a été envoyé à l\'adresse {email}. Cet email contient un lien pour valider la création du compte.',
      adminMode: 'Confirmez votre identité pour passer en mode administration.',
      adminModePromptTitle: 'Mode administration',
      adminModePromptMsg: 'Votre compte est un compte de super-administrateur. Souhaitez-vous activer le mode administration pour cette session ?',
      adminModePromptAccept: 'Mode administration',
      adminModePromptDecline: 'Session normale',
      oauth: 'Connectez-vous avec :',
      error: 'Erreur',
      rememberMe: 'Se souvenir de moi',
      '2FACode': 'Code à 6 chiffres ou code de récupération',
      '2FAInfo': 'Saisissez un code de vérification pour continuer. Vous pouvez obtenir ce code depuis l\'application de vérification sur votre téléphone. En cas de perte de votre appareil, vous pouvez utiliser le code de récupération téléchargé à la configuration de l\'authentification à 2 facteurs.',
      configure2FA: 'Configurer l\'authentification à 2 facteurs',
      configure2FAQRCode: 'QR code de configuration de l\'authentification à 2 facteurs',
      configure2FAQRCodeMsg: 'Scannez ce QR code avec un outil d\'authentification de votre choix (comme Authy ou Google Authenticator), puis saisissez le code à 6 chiffres proposé par cette application.',
      configure2FACode: 'Code à 6 chiffres',
      recovery2FA: 'Code de récupération',
      recovery2FAInfo: 'Attention ! Le code de récupération ci-dessous est à conserver précieusement. Sans lui, vous ne pourrez pas récupérer votre compte en cas de perte de l\'appareil sur lequel vous venez de configurer l\'authentification à 2 facteurs.',
      recovery2FACode: 'Code de récupération : ',
      recovery2FADownload: 'Télécharger un fichier contenant le code de récupération',
      recovery2FAContent: 'Code de récupération de l\'authentification à 2 facteurs {name}',
      plannedDeletion: 'Suppression programmée',
      cancelDeletion: 'Annuler la suppression de l\'utilisateur',
      siteLogo: 'Logo du site',
      partnerInvitation: 'Invitation partenaire',
      changeHost: 'Compte associé au back-office'
    },
    siteAdmin: {
      account: 'Compte',
      '2FAActive': 'Authentification à 2 facteurs active',
      plannedDeletion: 'Suppression prévue le {date}',
      cancelDeletion: 'Annuler la suppression planifiée de {name}',
      revokeSessions: 'Déconnecter {name} de toutes ses sessions',
      confirmRevokeSessionsMsg: 'Toutes les sessions de cet utilisateur seront fermées. Les pages déjà ouvertes restent utilisables quelques minutes, jusqu\'au renouvellement de leur jeton de session.',
      confirmDeleteMsg: 'Le compte {email} sera supprimé définitivement, et retiré de toutes les organisations dont il est membre.'
    },
    oauthConsent: {
      title: '{client} souhaite accéder à votre compte',
      willBeAble: 'Cette application pourra :',
      redirectHost: 'Vous serez ensuite redirigé vers {host}.',
      account: 'Compte utilisé',
      personalAccount: 'Compte personnel',
      organizationAccount: 'Organisation',
      allow: 'Autoriser',
      deny: 'Refuser',
      broadScope: 'Accès étendu',
      unverifiedTitle: 'Application non vérifiée',
      unverifiedCimd: '{client} n\'est pas une application vérifiée. Elle s\'est identifiée avec l\'adresse {url} ; personne ne l\'a contrôlée.',
      unverifiedDcr: '{client} n\'est pas une application vérifiée. Elle a été enregistrée automatiquement ; personne n\'a contrôlé son identité.',
      resourceMcp: 'Elle demande l\'accès au serveur MCP de cette plateforme.',
      resourceApi: 'Elle demande l\'accès à l\'API de cette plateforme.',
      noOrganization: 'Vous n\'êtes administrateur d\'aucune organisation pouvant autoriser cette application.',
      organization: 'Organisation',
      nhi: 'Identité de l\'application',
      nhiHint: 'Les comptes de service de l\'organisation, gérés par ses administrateurs sur la page de l\'organisation.',
      noNhi: 'Cette organisation n\'a aucun compte de service utilisable par cette application (dont les portées couvrent au moins une des autorisations demandées). Les comptes de service sont gérés par les administrateurs sur la page de l\'organisation.',
      manageNhis: 'Gérer les comptes de service',
      permissions: 'Autorisations accordées',
      lifetime: 'Durée de l\'autorisation',
      lifetime1d: '1 jour',
      lifetime7d: '7 jours',
      lifetime30d: '30 jours',
      lifetime90d: '90 jours',
      lifetime1y: '1 an',
      errorTitle: 'Autorisation impossible',
      errors: {
        interactionExpired: 'La demande d\'autorisation a expiré ou a déjà été traitée. Retournez dans l\'application et recommencez.',
        unauthorized: 'Votre session a expiré ou vous n\'êtes pas connecté. Reconnectez-vous puis recommencez depuis l\'application.',
        forbidden: 'Votre session ne permet pas de donner cette autorisation.',
        generic: 'La demande d\'autorisation a échoué (code : {code}).'
      }
    },
    organization: {
      addMember: 'Inviter un utilisateur à rejoindre l\'organisation',
      disableInvite: 'Cette organisation a atteint son nombre maximal de membres.',
      deleteMember: 'Supprimer cet utilisateur de la liste des membres de l\'organisation',
      editMember: 'Modifier le rôle de cet utilisateur dans l\'organisation',
      memberReadOnly: 'L\'appartenance de cet utilisateur à l\'organisation est issue d\'un fournisseur d\'identité et ne peut pas être modifiée ici.',
      confirmEditMemberTitle: 'Modifier {name}',
      confirmDeleteMemberTitle: 'Exclure {name}',
      confirmDeleteMemberMsg: 'Voulez-vous vraiment supprimer cet utilisateur de la liste des membres de l\'organisation {org} ?',
      deleteMemberSelfWarning: 'Il s\'agit de votre propre appartenance : vous risquez de perdre l\'accès à cette organisation et à ses ressources, sans pouvoir annuler vous-même ce changement.',
      editMemberSelfWarning: 'Vous modifiez votre propre rôle : vous risquez de perdre vos droits d\'administration sur cette organisation, sans pouvoir annuler vous-même ce changement.',
      deleteMemberLastAdmin: 'Vous êtes le dernier administrateur de cette organisation : nommez d\'abord un autre administrateur avant de la quitter.',
      deleteMemberLastMember: 'Vous êtes le dernier membre de cette organisation et ne pouvez pas la quitter. Si elle ne sert plus, elle doit être supprimée.',
      editMemberLastAdmin: 'Vous êtes le dernier administrateur de cette organisation : nommez d\'abord un autre administrateur avant de changer votre rôle.',
      deleteMemberSuccess: 'L\'utilisateur {name} a été exclu de l\'organisation',
      inviteEmail: 'Adresse email de l\'utilisateur',
      inviteSuccess: 'Une invitation a été envoyée à l\'adresse {email}',
      invitePartnerSuccess: 'Une invitation a été envoyée à l\'adresse {email}',
      memberConflict: 'Cet utilisateur est déjà membre',
      departmentLabelTitle: 'Libellé du concept « département »',
      departmentLabelHelp: 'Laissez vide pour afficher « {defaultDepartmentLabel} ». Renseignez-le pour utiliser un autre vocabulaire comme « service », « agence », etc.',
      addDepartment: 'Créer {departmentLabel}',
      editDepartment: 'Modifier {departmentLabel}',
      deleteDepartment: 'Supprimer {departmentLabel}',
      confirmEditDepartmentTitle: 'Modifier {name}',
      confirmDeleteDepartmentTitle: 'Supprimer {name}',
      confirmDeleteDepartmentMsg: 'Voulez-vous vraiment supprimer {name} de votre organisation ?',
      deleteDepartmentHasMembers: 'Ce département est affecté à {count} membre de l\'organisation. Vous ne pouvez pas le supprimer avant d\'avoir corrigé cette situation. | Ce département est affecté à {count} membres de l\'organisation. Vous ne pouvez pas le supprimer avant d\'avoir corrigé cette situation.',
      departmentIdInvalid: 'L\'identifiant ne doit contenir que des lettres, des chiffres et des espaces.',
      inviteLink: 'En cas de problème dans la communication par email, vous pouvez envoyer le lien de confirmation ci-dessous par un autre moyen. Attention ! Vous risquez d\'insérer dans la base utilisateur une adresse email erronée ou non fonctionnelle. Cette adresse email pourra poser de multiples problèmes par la suite : changement de mot de passe, envoi d\'alertes, etc.',
      '2FARoles': 'Authentification à 2 facteurs.',
      '2FARolesMsg': 'Rendre obligatoire l\'authentification à 2 facteurs pour les utilisateurs possédant ces rôles.',
      sendInvitationLink: 'Renvoyer un lien d\'invitation',
      addPartner: 'Inviter une organisation partenaire',
      deletePartner: 'Supprimer ce partenaire',
      depSortCreation: 'Derniers créés',
      depSortAlpha: 'Ordre alphabétique',
      deletePartnerWarning: 'Les permissions accordées à cette organisation sur vos ressources lui seront retirées.',
      partnerInvitationExpired: 'invitation expirée',
      partnersQuotaHelp: 'Les invitations en attente comptent dans le quota, sauf celles qui ont expiré.',
      partnersQuotaPending: '{count} invitation en attente occupe une place : supprimez-la pour la libérer, ou attendez son expiration. | {count} invitations en attente occupent une place : supprimez-en une pour la libérer, ou attendez son expiration.',
      fromCache: 'Dernière synchronisation de cette liste avec le fournisseur d\'identité : {fromNow}.',
      roleLabel: 'Libellé du rôle « {role} »',
      infoTitle: 'Informations',
      siteUsersTitle: 'Comptes du site',
      siteUsersHelp: 'Comptes créés sur ce site, le site principal de l\'organisation. En tant qu\'administrateur de l\'organisation, vous pouvez réinitialiser leur authentification à 2 facteurs, annuler une suppression planifiée, fermer leurs sessions ou les supprimer.',
      nhisTitle: 'Comptes de service (identités non humaines)',
      nhisHelp: 'Les comptes de service sont des identités non humaines de l\'organisation. Ils s\'authentifient avec un jeton émis par un fournisseur d\'identité de confiance (par exemple un cluster Kubernetes), ou servent d\'identité aux applications OAuth (par exemple un agent IA) qu\'un administrateur y connecte. Ils n\'ont pas d\'email et leurs sessions sont de courte durée.',
      addNhi: 'Créer un compte de service',
      editNhi: 'Modifier le compte de service',
      deleteNhi: 'Supprimer le compte de service',
      confirmDeleteNhiTitle: 'Supprimer le compte de service {name}',
      confirmDeleteNhiMsg: 'Voulez-vous vraiment supprimer ce compte de service ? Les jetons en cours cesseront de fonctionner à leur expiration.',
      nhiIssuer: 'Émetteur de jetons (issuer)',
      nhiSubject: 'Sujet (subject)',
      nhiKeyBindingHint: 'Laissez l\'émetteur et le sujet vides pour un compte de service utilisé uniquement par des applications OAuth.',
      nhiOauthOnly: 'Connexions OAuth uniquement',
      nhiConnections: 'Connexions OAuth',
      nhiConnectionsCount: '{count} connexion | {count} connexions',
      nhiConnectionLastUsed: 'dernière utilisation le {date}',
      nhiConnectionNeverUsed: 'jamais utilisée',
      nhiConnectionExpires: 'expire le {date}',
      revokeNhiConnections: 'Révoquer les connexions',
      revokeNhiConnectionsTitle: 'Révoquer les connexions de {name}',
      revokeNhiConnectionsWarning: 'Le client ne pourra plus agir avec ce compte de service. Ses jetons d\'accès déjà émis restent valables jusqu\'à {duration}.',
      nhiAllowedIps: 'Adresses autorisées (optionnel)',
      nhiAllowedIpsHint: "Adresses ou sous-réseaux CIDR depuis lesquels l'échange de jeton est accepté, par exemple 203.0.113.5 ou 10.4.0.0/16. Laissez vide pour accepter toute adresse.",
      nhiIpBinding: "Lier la session à l'adresse depuis laquelle elle a été obtenue",
      nhiIpBindingHint: "Un jeton dérobé devient inutilisable depuis ailleurs. N'activez cette option que si ce compte de service appelle toujours depuis une adresse stable : une adresse de sortie changeante (pool NAT, double pile) casserait ses sessions.",
      nhiScopes: 'Portées (optionnel)',
      nhiScopesHint: 'Les autorisations de ce compte de service, par exemple datasets:read ou datasets. Laissez vide pour un compte sans restriction qui agit avec tous les droits de son rôle.',
      nhiUnrestricted: 'Accès sans restriction (tous les droits de son rôle)',
      nhiJwks: 'JWKS (optionnel, si le fournisseur n\'est pas accessible publiquement)',
      nhiClientId: 'Identifiant client (client_id)',
      nhiJwksInvalid: 'JSON invalide pour le JWKS : {message}'
    },
    invitation: {
      title: 'Invitation validée',
      msgSameUser: 'Votre invitation à être membre d\'une organisation a bien été acceptée. Vous pouvez consulter <a href="{profileUrl}">votre profil</a>.',
      msgDifferentUser: 'Cette invitation à être membre d\'une organisation a bien été acceptée. Vous pouvez <a href="{loginUrl}">vous connecter</a> avec le compte invité.'
    },
    avatar: {
      changeUser: 'Changer l\'avatar de votre compte',
      changeOrganization: 'Changer l\'avatar de l\'organisation',
      changeDepartment: 'Changer l\'avatar de « {departmentName} »',
      reset: 'Rétablir l\'avatar par défaut'
    },
    me: {
      emailNotEditable: 'Cette adresse ne peut pas être modifiée.',
      noOrganization: 'Vous n\'êtes membre d\'aucune organisation.',
      operations: 'Opérations sensibles',
      deleteMyself: 'Supprimer ce compte',
      deleteMyselfAlert: 'Si vous supprimez votre compte utilisateur, vous disposerez d\'un délai de {plannedDeletionDelay} jours pour annuler l\'opération, après quoi toutes les données associées seront supprimées et ne pourront plus être récupérées.',
      deleteMyselfCheck: 'Cochez cette case et cliquez sur OK pour confirmer la suppression de l\'utilisateur {name} et de toutes ses données.',
      accountChanges: 'Gestion des changements de compte',
      defaultOrg: 'Activer ce compte par défaut à chaque connexion',
      ignorePersonalAccount: 'Cochez cette case si vous ne souhaitez jamais utiliser la plateforme en dehors d\'une organisation',
      sessions: 'Vos sessions',
      deleteSession: 'Supprimer la session sur {deviceName} ?',
      deleteSessionWarning: 'La suppression de la session peut prendre jusqu\'à {duration} pour être entièrement appliquée.',
      settings: 'Vos paramètres',
      connectedApplications: 'Applications connectées',
      revokeApplication: 'Révoquer l\'accès',
      revokeApplicationTitle: 'Révoquer l\'accès de {name} ?',
      revokeApplicationWarning: 'L\'application ne pourra plus utiliser votre compte. Ses jetons d\'accès déjà émis restent valables jusqu\'à {duration}.',
      applicationGrantedOn: 'Autorisée le {date}',
      applicationLastUsed: 'dernière utilisation le {date}',
      applicationNeverUsed: 'jamais utilisée',
      applicationExpires: 'expire le {date}',
      applicationPersonalAccount: 'Compte personnel'
    },
    colorsPreview: {
      title: 'Aperçu du rendu des couleurs',
      cardTitle: 'Un exemple de carte',
      cardText: 'Elle utilise la couleur des « surfaces ».'
    },
    partnerInvitation: {
      msg1: 'L\'organisation {name} souhaite ajouter {partnerName} comme partenaire avec {email} comme adresse de contact.',
      msg2: 'Le nom « {partnerName} » est indicatif et ne correspond pas nécessairement au libellé exact de votre organisation.',
      diffEmail: 'Vous êtes connecté avec le compte utilisateur {userName} ({userEmail}). Vous pouvez vous connecter avec un autre compte ou créer un nouveau compte en cliquant sur le bouton ci-dessous.',
      noUser1: 'Vous avez déjà un compte ? Vous pouvez vous connecter et vous serez redirigé vers cette page par la suite.',
      noUser2: 'Vous n\'avez pas encore de compte ? Vous pouvez en créer un et vous serez redirigé vers cette page par la suite.',
      noOrg: 'Vous n\'appartenez à aucune organisation. Vous pouvez créer une nouvelle organisation et accepter l\'invitation en son nom.',
      org: 'Vous pouvez accepter cette invitation au nom d\'une organisation dont vous êtes administrateur, ou bien créer une nouvelle organisation et accepter l\'invitation en son nom.',
      createOrg: 'Créer une nouvelle organisation',
      newOrgName: 'Nom de la nouvelle organisation',
      create: 'Créer',
      acceptAs: 'Accepter au nom de {name}'
    },
    changeHost: {
      msg1: 'Le compte {email} n\'existe pas sur {host} mais il existe sur {mainHost}.',
      sso1: 'Solution : utiliser {mainHost} pour se connecter',
      sso2: 'La page de connexion propose un bouton pour se connecter depuis {mainHost} que vous pouvez utiliser. Vous pouvez aussi utiliser <a class="text-primary" href="{mainHostLogin}">ce lien</a>.',
      solution1: 'Solution : déplacer le compte vers {host}',
      solution2: 'Si vous choisissez cette solution, vous perdrez la possibilité de vous connecter à {mainHost}.',
      confirmMigration: 'Déplacer le compte vers {host} et perdre l\'accès à {mainHost}'
    },
    orgStorage: {
      activate: 'Activer le stockage secondaire d\'utilisateurs',
      link: 'Lien de connexion pour utiliser ce stockage secondaire',
      ldap: 'Configuration LDAP'
    }
  },
  errors: {
    badEmail: 'Adresse email non renseignée ou malformée.',
    badProviderInvitEmail: 'L\'adresse email que vous venez d\'utiliser pour vous connecter ne correspond pas à celle de l\'invitation que vous avez reçue',
    maxCreatedOrgs: 'L\'utilisateur ne peut pas créer plus d\'organisations. Quota atteint.',
    permissionDenied: 'Permissions insuffisantes.',
    nonEmptyOrganization: 'Il faut supprimer les autres membres de l\'organisation',
    userUnknown: 'Utilisateur inconnu.',
    orgaUnknown: 'Organisation inconnue.',
    invitationConflict: 'Cet utilisateur est déjà membre de cette organisation.',
    unknownRole: 'Rôle {role} inconnu.',
    adminRoleRequired: 'La liste des rôles doit garder le rôle admin.',
    serviceUnavailable: 'Service indisponible pour cause de maintenance.',
    badCredentials: 'Adresse email ou mot de passe invalide.',
    updatePassword: 'Il est nécessaire de mettre à jour votre mot de passe, car il n\'a pas été changé depuis une période trop longue, conformément à nos politiques de sécurité.',
    missingToken: 'Le paramètre id_token est manquant.',
    invalidToken: 'Le jeton n\'est pas valide. Il est peut-être périmé.',
    differentPasswords: 'Les mots de passe sont différents',
    noPasswordless: 'L\'authentification sans mot de passe n\'est pas acceptée par ce service.',
    rateLimitAuth: 'Trop de tentatives dans un bref intervalle. Veuillez patienter avant d\'essayer de nouveau.',
    invalidInvitationToken: 'Le lien d\'invitation que vous avez reçu est invalide.',
    expiredInvitationToken: 'Le lien d\'invitation que vous avez reçu a expiré, vous ne pouvez plus accepter cette invitation.',
    maxNbMembers: 'L\'organisation contient déjà le nombre maximal de membres autorisé par ses quotas.',
    maxNbDepartments: 'L\'organisation contient déjà le nombre maximal de départements autorisé par ses quotas.',
    maxNbPartners: 'L\'organisation a déjà le nombre maximal de partenaires autorisé par ses quotas, invitations en attente non expirées comprises.',
    unknownOAuthProvider: 'Identification OAuth non prise en charge.',
    unknownSAMLProvider: 'Identification SAML non prise en charge.',
    adminModeOnly: 'Fonctionnalité réservée aux super-administrateurs.',
    adminChangeHostBlocked: 'Les super-administrateurs ne peuvent pas transférer leur compte vers un site secondaire. Connectez-vous depuis le site principal.',
    emailNotConfirmed: 'Votre adresse email n\'a pas encore été confirmée. Un nouveau lien de confirmation vient de vous être envoyé, ouvrez-le pour activer votre compte.',
    '2FANotConfigured': 'L\'authentification à 2 facteurs est nécessaire pour ce compte et n\'est pas encore configurée.',
    passwordless2FA: 'L\'authentification sans mot de passe est incompatible avec l\'authentification à 2 facteurs requise pour ce compte.',
    bad2FAToken: 'Code de vérification erroné ou périmé pour l\'authentification à 2 facteurs',
    plannedDeletion: 'La suppression de l\'utilisateur {name} et de toutes ses informations est programmée pour le {plannedDeletion}.',
    onlyCreateInvited: 'Impossible de créer un utilisateur en dehors d\'une invitation.',
    badIDPQuery: 'Requête considérée comme invalide par le fournisseur d\'identité.',
    badIDPResponse: 'Réponse du fournisseur d\'identité invalide, veuillez recommencer la connexion.',
    duplicateDep: 'Le nouveau département est un doublon',
    passwordEntropy: 'Le mot de passe est trop faible.',
    passwordMinLength: 'Le mot de passe doit contenir au moins {minLength} caractères.',
    passwordMinCharClasses: 'Le mot de passe doit contenir au moins {minCharClasses} classes de caractères (minuscule, majuscule, chiffre, caractère spécial).',
    forbiddenPassword: 'Le mot de passe a été trouvé dans une liste de mots de passe connus et ne peut pas être utilisé.',
    samePassword: 'Le nouveau mot de passe doit être différent de l\'ancien.',
    conflict2FA: 'L\'authentification à 2 facteurs est déjà configurée pour ce compte.',
    oauthNoEmail: 'Connexion refusée : le fournisseur d\'identité n\'a transmis aucune adresse email.',
    oauthEmailNotVerified: 'Connexion refusée : le fournisseur d\'identité n\'indique pas cette adresse email comme vérifiée.',
    githubNoVerifiedEmail: 'Connexion refusée : aucune adresse email principale vérifiée n\'a été trouvée sur le compte GitHub.',
    facebookDisabled: 'La connexion avec Facebook est désactivée : Facebook n\'indique pas si l\'adresse email a été vérifiée.',
    partnerInvitationMismatch: 'Cette requête ne correspond pas à l\'invitation envoyée.',
    partnerConflict: 'Cette organisation est déjà partenaire.',
    noPendingPartnerInvitation: 'Aucune invitation n\'est en attente de validation.',
    memberOfParentOrg: 'Cet utilisateur est membre de l\'organisation parente, il ne peut pas être ajouté à un département.',
    memberOfDepartment: 'Cet utilisateur est membre d\'un département, il ne peut pas être ajouté à l\'organisation parente.',
    departmentUnknown: 'Département inconnu.',
    unknownOrgRole: 'Rôle {role} inconnu dans l\'organisation {org}.',
    missingDepartmentAttribute: 'Le fournisseur d\'identité n\'a pas transmis l\'attribut de département, qui est obligatoire.',
    otherCoreIdProvider: 'Cet utilisateur est déjà lié à un autre fournisseur d\'identité principal.',
    authOnlyOtherSiteChain: 'Impossible d\'utiliser le site {host} comme référence pour l\'authentification : il est lui aussi configuré pour s\'authentifier uniquement sur un autre site.',
    spamSuspected: 'Message refusé : l\'activité ressemble à celle d\'un robot spammeur.',
    rateLimitMessages: 'Trop de messages dans un bref intervalle. Veuillez patienter avant d\'essayer de nouveau.'
  },
  mails: {
    // the message forwarded by the contact form
    contact: {
      intro: 'Message transmis par le formulaire de contact de {site}, envoyé par {from}'
    },
    creation: {
      subject: 'Bienvenue sur {host}',
      text: `
Une demande de création de compte a été faite depuis {host} pour cette adresse email. Pour activer le compte, copiez le lien ci-dessous dans votre navigateur. Il est valide 15 minutes.

{link}

Si vous n'êtes pas à l'origine de ce message ou si vous rencontrez un problème, contactez-nous à {contact}.
      `,
      htmlMsg: 'Une demande de création de compte a été faite depuis <a href="{origin}">{host}</a> pour cette adresse email. Pour la confirmer, cliquez sur le bouton ci-dessous. Le lien est valide 15 minutes.',
      htmlButton: 'Valider la création de compte',
      htmlAlternativeLink: 'Si le bouton ci-dessus ne fonctionne pas, vous pouvez copier ce lien dans la barre d\'adresse de votre navigateur :',
      htmlCaption: 'Si vous n\'êtes pas à l\'origine de ce message ou si vous rencontrez un problème, contactez-nous à <a href="mailto:{contact}">{contact}</a>.'
    },
    login: {
      subject: 'Connexion à {host}',
      text: `
Une demande de connexion a été faite depuis {host}. Pour la confirmer, copiez le lien ci-dessous dans votre navigateur. Il est valide 15 minutes.

{link}

Si vous n'êtes pas à l'origine de ce message ou si vous rencontrez un problème, contactez-nous à {contact}.
      `,
      htmlMsg: 'Une demande de connexion a été faite depuis <a href="{origin}">{host}</a>. Pour la confirmer, cliquez sur le bouton ci-dessous. Le lien est valide 15 minutes.',
      htmlButton: 'Se connecter',
      htmlAlternativeLink: 'Si le bouton ci-dessus ne fonctionne pas, vous pouvez copier ce lien dans la barre d\'adresse de votre navigateur :',
      htmlCaption: 'Si vous n\'êtes pas à l\'origine de ce message ou si vous rencontrez un problème, contactez-nous à <a href="mailto:{contact}">{contact}</a>.'
    },
    noCreation: {
      subject: 'Échec de connexion sur {host}',
      text: `
Une demande de connexion a été faite depuis {host}, mais elle a été rejetée car cette adresse email est inconnue ou n'a pas été validée.

Si vous n'êtes pas à l'origine de ce message ou si vous rencontrez un problème, contactez-nous à {contact}.
      `,
      htmlMsg: 'Une demande de connexion a été faite depuis <a href="{origin}">{host}</a>, mais elle a été rejetée car cette adresse email est inconnue ou n\'a pas été validée.',
      htmlCaption: 'Si vous n\'êtes pas à l\'origine de ce message ou si vous rencontrez un problème, contactez-nous à <a href="mailto:{contact}">{contact}</a>.'
    },
    conflict: {
      subject: 'Échec de création de compte sur {host}',
      text: `
Une demande de création de compte a été faite depuis {host}, mais elle a été rejetée car cette adresse email est déjà associée à un compte.

Si vous n'êtes pas à l'origine de ce message ou si vous rencontrez un problème, contactez-nous à {contact}.
      `,
      htmlMsg: 'Une demande de création de compte a été faite depuis <a href="{origin}">{host}</a>, mais elle a été rejetée car cette adresse email est déjà associée à un compte.',
      htmlCaption: 'Si vous n\'êtes pas à l\'origine de ce message ou si vous rencontrez un problème, contactez-nous à <a href="mailto:{contact}">{contact}</a>.'
    },
    invitation: {
      subject: 'Rejoignez l\'organisation {organization} sur {host}',
      text: `
Un administrateur de l'organisation {organization} vous a invité à la rejoindre. Pour accepter cette invitation, copiez le lien ci-dessous dans votre navigateur. Il est valide 10 jours.

{link}

Si vous n'êtes pas à l'origine de ce message ou si vous rencontrez un problème, contactez-nous à {contact}.
      `,
      htmlMsg: `
Un administrateur de l'organisation {organization} vous a invité à la rejoindre. Pour accepter cette invitation, cliquez sur le bouton ci-dessous. Le lien est valide 10 jours.
      `,
      htmlButton: 'Accepter l\'invitation',
      htmlAlternativeLink: 'Si le bouton ci-dessus ne fonctionne pas, vous pouvez copier ce lien dans la barre d\'adresse de votre navigateur :',
      htmlCaption: 'Si vous n\'êtes pas à l\'origine de ce message ou si vous rencontrez un problème, contactez-nous à <a href="mailto:{contact}">{contact}</a>.'
    },
    invitationSecondary: {
      subject: 'Rejoignez l\'organisation {organization} sur {host}',
      text: `
Un administrateur de l'organisation {organization} vous a invité à la rejoindre sur {host} pour accéder à {secondaryHost}. Pour accepter cette invitation, copiez le lien ci-dessous dans votre navigateur. Il est valide 10 jours.

{link}

Si vous n'êtes pas à l'origine de ce message ou si vous rencontrez un problème, contactez-nous à {contact}.
      `,
      htmlMsg: `
Un administrateur de l'organisation {organization} vous a invité à la rejoindre sur {host} pour accéder à <b>{secondaryHost}</b>. Pour accepter cette invitation, cliquez sur le bouton ci-dessous. Le lien est valide 10 jours.
      `,
      htmlButton: 'Accepter l\'invitation',
      htmlAlternativeLink: 'Si le bouton ci-dessus ne fonctionne pas, vous pouvez copier ce lien dans la barre d\'adresse de votre navigateur :',
      htmlCaption: 'Si vous n\'êtes pas à l\'origine de ce message ou si vous rencontrez un problème, contactez-nous à <a href="mailto:{contact}">{contact}</a>.'
    },
    partnerInvitation: {
      subject: '{organization} souhaite ajouter {partner} à ses partenaires sur {host}',
      text: `
L'organisation {organization} souhaite ajouter {partner} à ses organisations partenaires sur {host}. Vous recevez ce message en tant que contact de {partner}. Pour accepter ce partenariat, copiez le lien ci-dessous dans votre navigateur : vous pourrez choisir ou créer l'organisation qui représente {partner}. Il est valide 10 jours.

{link}

Si vous n'êtes pas à l'origine de ce message ou si vous rencontrez un problème, contactez-nous à {contact}.
      `,
      htmlMsg: 'L\'organisation {organization} souhaite ajouter {partner} à ses organisations partenaires sur {host}. Vous recevez ce message en tant que contact de {partner}. Pour accepter ce partenariat, cliquez sur le bouton ci-dessous : vous pourrez choisir ou créer l\'organisation qui représente {partner}. Le lien est valide 10 jours.',
      htmlButton: 'Accepter le partenariat',
      htmlAlternativeLink: 'Si le bouton ci-dessus ne fonctionne pas, vous pouvez copier ce lien dans la barre d\'adresse de votre navigateur :',
      htmlCaption: 'Si vous n\'êtes pas à l\'origine de ce message ou si vous rencontrez un problème, contactez-nous à <a href="mailto:{contact}">{contact}</a>.'
    },
    action: {
      subject: 'Renouvellement de votre mot de passe sur {host}',
      text: `
Une demande de renouvellement du mot de passe a été faite pour votre compte sur {host}. Pour choisir un nouveau mot de passe, copiez le lien ci-dessous dans votre navigateur. Il est valide 15 minutes.

{link}

Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : votre mot de passe ne change pas. En cas de problème, contactez-nous à {contact}.
      `,
      htmlMsg: 'Une demande de renouvellement du mot de passe a été faite pour votre compte sur <a href="{origin}">{host}</a>. Pour choisir un nouveau mot de passe, cliquez sur le bouton ci-dessous. Le lien est valide 15 minutes.',
      htmlButton: 'Choisir un nouveau mot de passe',
      htmlAlternativeLink: 'Si le bouton ci-dessus ne fonctionne pas, vous pouvez copier ce lien dans la barre d\'adresse de votre navigateur :',
      htmlCaption: 'Si vous n\'êtes pas à l\'origine de cette demande, ignorez ce message : votre mot de passe ne change pas. En cas de problème, contactez-nous à <a href="mailto:{contact}">{contact}</a>.'
    },
    plannedDeletion: {
      subject: 'Suppression de compte planifiée sur {host}',
      text: `
Votre compte {user} et toutes ses données seront définitivement supprimés le {plannedDeletion}{cause}. Pour le conserver, il suffit de vous connecter avant cette date avec ce lien :

{link}

Si vous n'êtes pas à l'origine de ce message ou si vous rencontrez un problème, contactez-nous à {contact}.
      `,
      htmlMsg: 'Votre compte {user} et toutes ses données seront définitivement supprimés le {plannedDeletion}{cause}. Pour le conserver, il suffit de vous connecter avant cette date.',
      htmlButton: 'Se connecter pour conserver mon compte',
      htmlAlternativeLink: 'Si le bouton ci-dessus ne fonctionne pas, vous pouvez copier ce lien dans la barre d\'adresse de votre navigateur :',
      htmlCaption: 'Si vous n\'êtes pas à l\'origine de ce message ou si vous rencontrez un problème, contactez-nous à <a href="mailto:{contact}">{contact}</a>.',
      causeInactivity: ', car il est inactif depuis le {date}'
    }
  },
  notifications: {
    sentInvitationTopic: 'une invitation est envoyée',
    sentInvitation: 'Un email a été envoyé à {email} avec une invitation à rejoindre l\'organisation {orgName}.',
    acceptedInvitationTopic: 'une invitation est acceptée',
    acceptedInvitation: 'L\'utilisateur {name} ({email}) a rejoint l\'organisation {orgName}.',
    userCreated: 'L\'utilisateur {name} ({email}) s\'est enregistré sur le site {host}.',
    userCreatedOrg: 'L\'utilisateur {name} ({email}) s\'est enregistré sur le site {host} dans l\'organisation {orgName}.',
    sentPartnerInvitationTopic: 'une invitation de partenaire est envoyée',
    sentPartnerInvitation: 'Un email a été envoyé à {email} avec une invitation pour l\'organisation {partnerName} à rejoindre l\'organisation {orgName} en tant que partenaire.',
    acceptedPartnerInvitationTopic: 'une invitation de partenaire est acceptée',
    acceptedPartnerInvitation: 'L\'organisation {partnerName} ({email}) a rejoint l\'organisation {orgName} en tant que partenaire.',
    addMemberTopic: 'un membre a été ajouté',
    addMember: 'L\'utilisateur {name} ({email}) a rejoint l\'organisation {orgName}.'
  },
  // server-side only (not in publicMessages): reported through
  // mainSiteWarnings on the sites API and by the boot check
  mainSite: {
    ignoredField: 'Le champ « {field} » est ignoré sur le site principal : cette configuration provient des variables d\'environnement.',
    ignoredCategory: 'La valeur enregistrée pour « {category} » est ignorée : MAIN_SITE_FROM_DB ne contient pas cette catégorie.'
  },
  // server-side only: simple-directory's own scopes, merged with the platform scopes
  scopes: {
    organizations: 'Toutes les portées sur les organisations',
    'organizations:read': 'Lire les organisations, leurs rôles et leurs membres',
    'all:read': 'Lire tout ce que permet le rôle, sur tous les services',
    'all:write': 'Lire et modifier tout ce que permet le rôle, sur tous les services',
    'all:admin': 'Tous les droits que permet le rôle, sur tous les services'
  }
}
