using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Whether the workspace composes slide videos, with the service it chose for `composition` and its own key, and how many it may still ask for today.
/// </summary>
[Serializable]
public record AssistantSlideshowsStatus : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether slide videos can be composed: a service is chosen for `composition` and its key can be read. Clients hide them otherwise. It stays true without a payment method, when `paymentMethodRequired` says a request would be refused.
    /// </summary>
    [JsonPropertyName("available")]
    public required bool Available { get; set; }

    /// <summary>
    /// How many the workspace may ask for each UTC day.
    /// </summary>
    [JsonPropertyName("dailyLimit")]
    public required int DailyLimit { get; set; }

    /// <summary>
    /// On a server that bills, whether the billing account needs a payment method first (CompositionNeedsPayment), so clients offer the upgrade instead. False elsewhere.
    /// </summary>
    [JsonPropertyName("paymentMethodRequired")]
    public required bool PaymentMethodRequired { get; set; }

    /// <summary>
    /// The service chosen for `composition`, or null when none is.
    /// </summary>
    [JsonPropertyName("provider")]
    public AiProvider? Provider { get; set; }

    /// <summary>
    /// How many the workspace may still ask for today. Midnight UTC starts the count again.
    /// </summary>
    [JsonPropertyName("remaining")]
    public required int Remaining { get; set; }

    /// <summary>
    /// Whether the chosen service's connection is its sandbox, which watermarks every video.
    /// </summary>
    [JsonPropertyName("sandbox")]
    public required bool Sandbox { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
