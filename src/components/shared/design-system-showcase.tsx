"use client";

import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Info,
  Layers,
  MoreHorizontal,
  Palette,
  Search,
  ShieldCheck,
  Sparkles,
  Type,
  User,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Container } from "@/components/layout/container";
import {
  FadeIn,
  HoverLift,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  Heading,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  Separator,
  Skeleton,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui";
import { SEMANTIC_COLOR_TOKENS } from "@/config/theme";

export function DesignSystemShowcase() {
  const tCommon = useTranslations("Common");
  const tAuth = useTranslations("Authentication");
  const tErrors = useTranslations("Errors");
  const tValidation = useTranslations("Validation");
  const tDashboard = useTranslations("Dashboard");
  const tCategories = useTranslations("Categories");
  const tServices = useTranslations("Services");
  const tProfile = useTranslations("Profile");
  const tDS = useTranslations("DesignSystem");

  const [switchAvailable, setSwitchAvailable] = React.useState(true);
  const [switchVerifiedOnly, setSwitchVerifiedOnly] = React.useState(false);
  const [dropdownPinned, setDropdownPinned] = React.useState(true);
  const [dropdownSort, setDropdownSort] = React.useState("rating");
  const [isLoadingDemo, setIsLoadingDemo] = React.useState(false);

  const handleLoadingDemo = () => {
    setIsLoadingDemo(true);
    window.setTimeout(() => setIsLoadingDemo(false), 1200);
  };

  return (
    <div className="bg-background py-10 pb-24">
      <Container className="space-y-16">
        {/* Hero Overview */}
        <FadeIn className="rounded-xl border border-border bg-surface p-6 sm:p-10">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="default">{tDS("heroBadgeFoundation")}</Badge>
            <Badge variant="accent">{tDS("heroBadgeBilingual")}</Badge>
            <Badge variant="success">{tDS("heroBadgeContrast")}</Badge>
            <Badge variant="outline">{tDS("versionBadge")}</Badge>
          </div>

          <div className="mt-4 grid gap-6 lg:grid-cols-12 lg:items-end">
            <div className="space-y-3 lg:col-span-8">
              <Heading variant="display">{tDS("heroTitle")}</Heading>
              <Text variant="lead">{tDS("heroDescription")}</Text>
            </div>
            <div className="rounded-lg border border-border bg-card p-4 shadow-xs lg:col-span-4">
              <p className="text-xs font-medium text-muted-foreground">
                {tDS("heroCalloutLabel")}
              </p>
              <p className="mt-1 text-base font-semibold text-foreground">
                {tDS("heroCalloutBody")}
              </p>
            </div>
          </div>
        </FadeIn>

        {/* 1. Semantic Color System */}
        <section aria-labelledby="section-colors" className="space-y-6">
          <div className="flex items-center gap-2.5">
            <Palette className="size-5 text-primary" />
            <Heading id="section-colors" variant="page">
              {tDS("sectionColorsTitle")}
            </Heading>
          </div>
          <Text variant="muted">{tDS("sectionColorsDesc")}</Text>

          <StaggerContainer className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {SEMANTIC_COLOR_TOKENS.map((token) => (
              <StaggerItem key={token.id}>
                <Card className="h-full overflow-hidden">
                  <div
                    className={`flex h-20 items-end justify-between border-b border-border p-3 ${token.bgClass} ${token.textClass ?? ""}`}
                  >
                    <span
                      dir="ltr"
                      className="font-mono text-xs font-medium opacity-90"
                    >
                      {token.cssVar}
                    </span>
                    <span
                      dir="ltr"
                      className="rounded-xs bg-background/85 px-2 py-0.5 font-mono text-[11px] font-medium text-foreground backdrop-blur-xs"
                    >
                      {token.bgClass}
                    </span>
                  </div>
                  <CardContent className="p-4">
                    <p className="font-semibold text-foreground">
                      {tDS(`colorTokens.${token.id}.name`)}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {tDS(`colorTokens.${token.id}.role`)}
                    </p>
                  </CardContent>
                </Card>
              </StaggerItem>
            ))}
          </StaggerContainer>
        </section>

        <Separator />

        {/* 2. Typography System (Arabic & Latin) */}
        <section aria-labelledby="section-typography" className="space-y-6">
          <div className="flex items-center gap-2.5">
            <Type className="size-5 text-primary" />
            <Heading id="section-typography" variant="page">
              {tDS("sectionTypographyTitle")}
            </Heading>
          </div>
          <Text variant="muted">{tDS("sectionTypographyDesc")}</Text>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Arabic Scale */}
            <Card dir="rtl" lang="ar">
              <CardHeader className="border-b border-border bg-surface/50">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">
                    {tDS("arabicCardTitle")}
                  </CardTitle>
                  <Badge variant="secondary">{tDS("arabicBadge")}</Badge>
                </div>
                <CardDescription>{tDS("arabicCardDesc")}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5 pt-6">
                <div>
                  <Text variant="caption">{tDS("typeDisplayLabel")}</Text>
                  <Heading variant="display">
                    {tDS("specimenArabic.display")}
                  </Heading>
                </div>
                <div>
                  <Text variant="caption">{tDS("typePageLabel")}</Text>
                  <Heading variant="page">{tDS("specimenArabic.page")}</Heading>
                </div>
                <div>
                  <Text variant="caption">{tDS("typeSectionLabel")}</Text>
                  <Heading variant="section">
                    {tDS("specimenArabic.section")}
                  </Heading>
                </div>
                <div>
                  <Text variant="caption">{tDS("typeSubsectionLabel")}</Text>
                  <Heading variant="subsection">
                    {tDS("specimenArabic.subsection")}
                  </Heading>
                </div>
                <div>
                  <Text variant="caption">{tDS("typeBodyLabel")}</Text>
                  <Text variant="body">{tDS("specimenArabic.body")}</Text>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
                  <div>
                    <Text variant="caption">{tDS("typeFieldLabel")}</Text>
                    <Text variant="label">{tCategories("title")}</Text>
                  </div>
                  <div>
                    <Text variant="caption">{tDS("typeCaptionLabel")}</Text>
                    <Text variant="caption">{tDS("typeCaptionSample")}</Text>
                  </div>
                  <div>
                    <Text variant="caption">{tDS("typeNumericLabel")}</Text>
                    <Text variant="numeric" className="text-lg" dir="ltr">
                      {tDS("specimenArabic.numeric")}
                    </Text>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Latin Scale */}
            <Card dir="ltr" lang="en">
              <CardHeader className="border-b border-border bg-surface/50">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">
                    {tDS("latinCardTitle")}
                  </CardTitle>
                  <Badge variant="secondary">{tDS("latinBadge")}</Badge>
                </div>
                <CardDescription>{tDS("latinCardDesc")}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5 pt-6">
                <div>
                  <Text variant="caption">{tDS("typeDisplayLabel")}</Text>
                  <Heading variant="display">
                    {tDS("specimenLatin.display")}
                  </Heading>
                </div>
                <div>
                  <Text variant="caption">{tDS("typePageLabel")}</Text>
                  <Heading variant="page">{tDS("specimenLatin.page")}</Heading>
                </div>
                <div>
                  <Text variant="caption">{tDS("typeSectionLabel")}</Text>
                  <Heading variant="section">
                    {tDS("specimenLatin.section")}
                  </Heading>
                </div>
                <div>
                  <Text variant="caption">{tDS("typeSubsectionLabel")}</Text>
                  <Heading variant="subsection">
                    {tDS("specimenLatin.subsection")}
                  </Heading>
                </div>
                <div>
                  <Text variant="caption">{tDS("typeBodyLabel")}</Text>
                  <Text variant="body">{tDS("specimenLatin.body")}</Text>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
                  <div>
                    <Text variant="caption">{tDS("typeFieldLabel")}</Text>
                    <Text variant="label">{tDS("specimenLatin.field")}</Text>
                  </div>
                  <div>
                    <Text variant="caption">{tDS("typeCaptionLabel")}</Text>
                    <Text variant="caption">
                      {tDS("specimenLatin.caption")}
                    </Text>
                  </div>
                  <div>
                    <Text variant="caption">{tDS("typeNumericLabel")}</Text>
                    <Text variant="numeric" className="text-lg">
                      {tDS("specimenLatin.numeric")}
                    </Text>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>

        <Separator />

        {/* 3. Buttons & Badges */}
        <section aria-labelledby="section-buttons" className="space-y-6">
          <div className="flex items-center gap-2.5">
            <Layers className="size-5 text-primary" />
            <Heading id="section-buttons" variant="page">
              {tDS("sectionButtonsTitle")}
            </Heading>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{tDS("buttonsCardTitle")}</CardTitle>
                <CardDescription>{tDS("buttonsCardDesc")}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-2">
                  <Text variant="caption">{tDS("semanticVariantsLabel")}</Text>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Button variant="default">{tDS("btnPrimary")}</Button>
                    <Button variant="secondary">{tDS("btnSecondary")}</Button>
                    <Button variant="accent">{tDS("btnAccent")}</Button>
                    <Button variant="outline">{tDS("btnOutline")}</Button>
                    <Button variant="ghost">{tDS("btnGhost")}</Button>
                    <Button variant="success">{tDS("btnSuccess")}</Button>
                    <Button variant="destructive">
                      {tDS("btnDestructive")}
                    </Button>
                    <Button variant="link">{tDS("btnLink")}</Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Text variant="caption">{tDS("sizesStatesLabel")}</Text>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Button size="sm" variant="outline">
                      {tDS("btnSmall")}
                    </Button>
                    <Button size="default">{tDS("btnDefault")}</Button>
                    <Button size="lg">
                      {tDS("btnLarge")}
                      <ArrowUpRight className="size-4 rtl:-scale-x-100" />
                    </Button>
                    <Button
                      size="icon"
                      variant="outline"
                      aria-label={tCommon("search")}
                    >
                      <Search className="size-4" />
                    </Button>
                    <Button
                      isLoading={isLoadingDemo}
                      onClick={handleLoadingDemo}
                      variant="secondary"
                    >
                      {isLoadingDemo
                        ? tCommon("processing")
                        : tDS("btnTriggerLoading")}
                    </Button>
                    <Button disabled>{tDS("btnDisabled")}</Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{tDS("badgesCardTitle")}</CardTitle>
                <CardDescription>{tDS("badgesCardDesc")}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-2">
                  <Text variant="caption">{tDS("badgeVariantsLabel")}</Text>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="default">{tDS("btnPrimary")}</Badge>
                    <Badge variant="secondary">{tDS("btnSecondary")}</Badge>
                    <Badge variant="outline">{tDS("btnOutline")}</Badge>
                    <Badge variant="accent">
                      <Sparkles className="size-3" />
                      {tCommon("featured")}
                    </Badge>
                    <Badge variant="success">
                      <ShieldCheck className="size-3" />
                      {tCommon("verified")}
                    </Badge>
                    <Badge variant="warning">
                      {tDashboard("pendingNoticeTitle")}
                    </Badge>
                    <Badge variant="info">{tServices("deliveryRemote")}</Badge>
                    <Badge variant="destructive">{tCommon("unavailable")}</Badge>
                  </div>
                </div>

                <div className="space-y-2">
                  <Text variant="caption">{tDS("avatarsSizesLabel")}</Text>
                  <div className="flex flex-wrap items-center gap-4">
                    <Avatar size="sm">
                      <AvatarFallback>{tDS("avatarSm")}</AvatarFallback>
                    </Avatar>
                    <Avatar size="md">
                      <AvatarFallback>{tDS("avatarMd")}</AvatarFallback>
                    </Avatar>
                    <Avatar size="lg">
                      <AvatarFallback>{tDS("avatarLg")}</AvatarFallback>
                    </Avatar>
                    <Avatar size="xl">
                      <AvatarFallback>{tDS("avatarXl")}</AvatarFallback>
                    </Avatar>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>

        <Separator />

        {/* 4. Form Controls */}
        <section aria-labelledby="section-forms" className="space-y-6">
          <Heading id="section-forms" variant="page">
            {tDS("sectionFormsTitle")}
          </Heading>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{tDS("inputsCardTitle")}</CardTitle>
                <CardDescription>{tDS("inputsCardDesc")}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="demo-title">
                    {tProfile("specializationLabel")}
                  </Label>
                  <Input
                    id="demo-title"
                    placeholder={tProfile("specializationPlaceholder")}
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="demo-gov">
                      {tProfile("governorateLabel")}
                    </Label>
                    <Select defaultValue="sanaa">
                      <SelectTrigger id="demo-gov">
                        <SelectValue
                          placeholder={tProfile("governoratePlaceholder")}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>
                            {tProfile("governoratesGroup")}
                          </SelectLabel>
                          <SelectItem value="sanaa">
                            {tProfile("govSanaa")}
                          </SelectItem>
                          <SelectItem value="aden">
                            {tProfile("govAden")}
                          </SelectItem>
                          <SelectItem value="taiz">
                            {tProfile("govTaiz")}
                          </SelectItem>
                          <SelectItem value="hadramaut">
                            {tProfile("govHadramaut")}
                          </SelectItem>
                          <SelectItem value="ibb">
                            {tProfile("govIbb")}
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="demo-disabled">
                      {tDS("disabledFieldLabel")}
                    </Label>
                    <Input
                      id="demo-disabled"
                      disabled
                      value={tDS("disabledFieldValue")}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="demo-invalid" className="text-destructive">
                    {tDS("invalidFieldLabel")}
                  </Label>
                  <Input
                    id="demo-invalid"
                    aria-invalid="true"
                    defaultValue={tDS("invalidFieldValue")}
                  />
                  <Text variant="caption" className="text-destructive">
                    {tValidation("invalidAmount")}
                  </Text>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="demo-bio">{tProfile("bioLabel")}</Label>
                  <Textarea
                    id="demo-bio"
                    placeholder={tProfile("bioPlaceholder")}
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{tDS("selectionCardTitle")}</CardTitle>
                <CardDescription>{tDS("selectionCardDesc")}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Checkboxes */}
                <div className="space-y-3">
                  <Text variant="label">{tServices("deliveryModeLabel")}</Text>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div className="flex items-center gap-2.5">
                      <Checkbox id="chk-onsite" defaultChecked />
                      <Label htmlFor="chk-onsite" className="font-normal">
                        {tServices("deliveryOnsite")}
                      </Label>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <Checkbox id="chk-remote" defaultChecked />
                      <Label htmlFor="chk-remote" className="font-normal">
                        {tServices("deliveryRemote")}
                      </Label>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <Checkbox id="chk-office" />
                      <Label htmlFor="chk-office" className="font-normal">
                        {tServices("deliveryOffice")}
                      </Label>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <Checkbox id="chk-disabled" disabled />
                      <Label htmlFor="chk-disabled" className="font-normal">
                        {tCommon("unavailable")}
                      </Label>
                    </div>
                  </div>
                </div>

                <Separator />

                {/* Radio Group */}
                <div className="space-y-3">
                  <Text variant="label">{tServices("pricingModelLabel")}</Text>
                  <RadioGroup defaultValue="fixed">
                    <div className="flex items-center gap-2.5">
                      <RadioGroupItem value="fixed" id="rad-fixed" />
                      <Label htmlFor="rad-fixed" className="font-normal">
                        {tServices("pricingFixed")}
                      </Label>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <RadioGroupItem value="hourly" id="rad-hourly" />
                      <Label htmlFor="rad-hourly" className="font-normal">
                        {tServices("pricingHourly")}
                      </Label>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <RadioGroupItem value="custom" id="rad-custom" />
                      <Label htmlFor="rad-custom" className="font-normal">
                        {tServices("pricingCustom")}
                      </Label>
                    </div>
                  </RadioGroup>
                </div>

                <Separator />

                {/* Switches */}
                <div className="space-y-3">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-surface/60 p-3">
                      <div className="space-y-0.5">
                        <Label htmlFor="sw-avail">
                          {tProfile("availabilityLabel")}
                        </Label>
                        <Text variant="caption">
                          {tProfile("availabilityHint")}
                        </Text>
                      </div>
                      <Switch
                        id="sw-avail"
                        checked={switchAvailable}
                        onCheckedChange={setSwitchAvailable}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-surface/60 p-3">
                      <div className="space-y-0.5">
                        <Label htmlFor="sw-verified">
                          {tProfile("verifiedFilterLabel")}
                        </Label>
                        <Text variant="caption">
                          {tProfile("verifiedFilterHint")}
                        </Text>
                      </div>
                      <Switch
                        id="sw-verified"
                        checked={switchVerifiedOnly}
                        onCheckedChange={setSwitchVerifiedOnly}
                      />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>

        <Separator />

        {/* 5. Feedback, Alerts, Overlays, Tabs & Skeletons */}
        <section aria-labelledby="section-feedback" className="space-y-6">
          <Heading id="section-feedback" variant="page">
            {tDS("sectionFeedbackTitle")}
          </Heading>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Alerts */}
            <div className="space-y-3">
              <Alert variant="default">
                <Info className="size-4" />
                <AlertTitle>{tDashboard("customerMode")} &amp; {tDashboard("providerMode")}</AlertTitle>
                <AlertDescription>
                  {tAuth("singleAccountNotice")}
                </AlertDescription>
              </Alert>

              <Alert variant="info">
                <Info className="size-4" />
                <AlertTitle>{tProfile("portfolioTipTitle")}</AlertTitle>
                <AlertDescription>
                  {tProfile("portfolioTipDescription")}
                </AlertDescription>
              </Alert>

              <Alert variant="success">
                <CheckCircle2 className="size-4" />
                <AlertTitle>{tProfile("qualificationVerifiedTitle")}</AlertTitle>
                <AlertDescription>
                  {tProfile("qualificationVerifiedDescription")}
                </AlertDescription>
              </Alert>

              <Alert variant="warning">
                <AlertTriangle className="size-4" />
                <AlertTitle>{tDashboard("pendingNoticeTitle")}</AlertTitle>
                <AlertDescription>
                  {tDashboard("pendingNoticeDescription")}
                </AlertDescription>
              </Alert>

              <Alert variant="destructive">
                <AlertCircle className="size-4" />
                <AlertTitle>{tErrors("genericTitle")}</AlertTitle>
                <AlertDescription>{tErrors("fileTooLarge")}</AlertDescription>
              </Alert>
            </div>

            {/* Tabs, Dialog, Dropdown, Tooltip, Skeletons */}
            <div className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle>{tDS("overlaysCardTitle")}</CardTitle>
                  <CardDescription>{tDS("overlaysCardDesc")}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-3">
                  {/* Dialog */}
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button variant="default">{tDS("openDialogBtn")}</Button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>
                          {tServices("requestConfirmTitle")}
                        </DialogTitle>
                        <DialogDescription>
                          {tServices("requestConfirmDescription")}
                        </DialogDescription>
                      </DialogHeader>
                      <div className="space-y-3 py-2">
                        <div className="rounded-md border border-border bg-surface p-3 text-sm">
                          <div className="flex items-center justify-between gap-2 font-medium">
                            <span>{tServices("sampleServiceTitle")}</span>
                            <span
                              dir="ltr"
                              className="font-numeric font-mono text-primary"
                            >
                              {tServices("sampleServiceRate")}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {tServices("sampleServiceLocation")}
                          </p>
                        </div>
                      </div>
                      <DialogFooter>
                        <DialogClose asChild>
                          <Button variant="outline">{tCommon("cancel")}</Button>
                        </DialogClose>
                        <DialogClose asChild>
                          <Button variant="default">
                            {tCommon("confirm")}
                          </Button>
                        </DialogClose>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>

                  {/* Dropdown Menu */}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline">
                        {tDS("optionsMenuBtn")}
                        <ChevronDown className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      <DropdownMenuLabel>{tCommon("actions")}</DropdownMenuLabel>
                      <DropdownMenuGroup>
                        <DropdownMenuItem>
                          <User className="size-4" />
                          <span>{tProfile("previewPublicProfile")}</span>
                          <DropdownMenuShortcut>
                            {tProfile("previewShortcut")}
                          </DropdownMenuShortcut>
                        </DropdownMenuItem>
                        <DropdownMenuCheckboxItem
                          checked={dropdownPinned}
                          onCheckedChange={setDropdownPinned}
                        >
                          {tProfile("showAvailabilityBadge")}
                        </DropdownMenuCheckboxItem>
                      </DropdownMenuGroup>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel>
                        {tProfile("defaultSortLabel")}
                      </DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={dropdownSort}
                        onValueChange={setDropdownSort}
                      >
                        <DropdownMenuRadioItem value="rating">
                          {tProfile("sortHighestRated")}
                        </DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="recent">
                          {tProfile("sortMostRecent")}
                        </DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {/* Tooltip */}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="secondary"
                        size="icon"
                        aria-label={tCommon("actions")}
                      >
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {tProfile("verifiedReviewRule")}
                    </TooltipContent>
                  </Tooltip>
                </CardContent>
              </Card>

              {/* Tabs & Skeleton */}
              <Card>
                <CardHeader>
                  <CardTitle>{tDS("tabsSkeletonCardTitle")}</CardTitle>
                  <CardDescription>
                    {tDS("tabsSkeletonCardDesc")}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Tabs defaultValue="loaded">
                    <TabsList>
                      <TabsTrigger value="loaded">
                        {tDS("tabLoaded")}
                      </TabsTrigger>
                      <TabsTrigger value="skeleton">
                        {tDS("tabSkeleton")}
                      </TabsTrigger>
                    </TabsList>

                    <TabsContent value="loaded">
                      <HoverLift className="rounded-lg border border-border bg-surface/50 p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <Avatar size="md">
                              <AvatarFallback>
                                {tProfile("sampleProviderInitials")}
                              </AvatarFallback>
                            </Avatar>
                            <div>
                              <div className="flex items-center gap-2">
                                <p className="font-semibold text-foreground">
                                  {tProfile("sampleProviderName")}
                                </p>
                                <Badge variant="success">
                                  {tCommon("verified")}
                                </Badge>
                              </div>
                              <p className="text-xs text-muted-foreground">
                                {tProfile("sampleProviderMeta")}
                              </p>
                            </div>
                          </div>
                          <Text
                            variant="numeric"
                            className="text-sm"
                            dir="ltr"
                          >
                            {tProfile("sampleProviderRating")}
                          </Text>
                        </div>
                      </HoverLift>
                    </TabsContent>

                    <TabsContent value="skeleton">
                      <div className="rounded-lg border border-border bg-surface/50 p-4">
                        <div className="flex items-center gap-3">
                          <Skeleton className="size-10 rounded-full" />
                          <div className="flex-1 space-y-2">
                            <Skeleton className="h-4 w-48" />
                            <Skeleton className="h-3 w-64" />
                          </div>
                          <Skeleton className="h-5 w-16" />
                        </div>
                      </div>
                    </TabsContent>
                  </Tabs>
                </CardContent>
                <CardFooter className="border-t border-border pt-4 text-xs text-muted-foreground">
                  {tDS("motionFootnote")}
                </CardFooter>
              </Card>
            </div>
          </div>
        </section>
      </Container>
    </div>
  );
}
